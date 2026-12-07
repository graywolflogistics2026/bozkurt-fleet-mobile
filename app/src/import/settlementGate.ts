import type { Extraction } from './types';
import { checkSettlementReconciliation } from './settlementReconciliation';
import {
  LINE_SUM_CHECKS,
  SUBTOTAL_CHECKS,
  buildPrimeStatementCheck,
  buildSettlementStatement,
  printedTotalsMatch,
  printedTotalsOf,
  settlementDeposit,
  statementPagesOf,
} from './settlementStatement';
import { buildPrimeGroupChecks } from './primeLineGroups';
import { splitPrimeLoads } from './primeLoads';
import { isPrimeCarrier } from './primeOperatingStatement';
import { checkSettlementDates, isDateGateSatisfied, settlementDateInputsOf, type DateIssue, type SettlementDateCheck } from './printedDates';
import { issueDifference as issueDifferenceOf, lineDetailsDifference, lineRouteProfit } from './reviewVerdict';
import { readMilesSplit } from './milesSplit';
import { blockDiagnosisLine, diagnosePrimeBlocks } from './primeStatementTemplate';
import type { CarrierCode } from './carrierCodes';
import type { ReconciliationIssue } from './settlementReconciliation';
import type { LineDetailsCause, StatementCheck } from './settlementStatement';
import { statementWeekOf } from '@/src/stats/statementRoute';
import { defaultPerDiemDaysForMiles } from '@/src/tax/perDiem';
import { num } from '@/src/lib/number';

// ONE PASS/FAIL GATE (owner decision 2026-10-31, batch D2 part 2.2). The
// import card AND saveExtraction() both call evaluateSettlementGate(); there
// is no override and no "Save anyway". Three outcomes:
//   pass       -> the CHECK AND CERTIFY card (headline numbers below);
//   fail       -> "We couldn't read this statement reliably. Nothing was
//                 saved." (after up to 2 automatic re-reads);
//   needs_date -> the card asks the one date question (Yes / pick a date).
// Prime: the statement gate (every check inside the statement, the cash
// chain with balance forward, statement week ending = settlement date),
// TOTAL REVENUE = the gross read on page 1, net due identity, deposit chain
// and the date gate. A date that disagrees with another printed date fails
// (a misread); a date that is only unusual (not a Friday, older than 14
// months, in the future) is asked, as built. When the statement passes but
// the LINE DETAILS do not reconcile, the week passes with
// lineDetails 'mismatch': it is saved from the statement and the
// mismatching line rows are not stored.
// Other carriers (and a Prime read with no statement page): printed totals identity within $1, required fields
// (week ending, gross, net due), the line items adding up to the printed
// totals (profit comes from those lines); no printed totals -> fail.

export type GateFailReason =
  // A content page failed after its retries (owner 2026-11-03, "p3
  // unreadable"): no statement check runs on a block with a missing page.
  | 'page_not_read'
  | 'statement_not_read'
  | 'statement_check_failed'
  | 'gross_differs'
  | 'net_due_differs'
  | 'deposit_differs'
  | 'date_mismatch'
  | 'date_unreadable'
  | 'missing_fields'
  | 'totals_not_printed'
  | 'totals_differ'
  | 'lines_differ';

export type GateHeadline = {
  weekEnding: string | null;
  carrier: string | null;
  revenue: number;
  netDue: number | null;
  // The printed deposit (Prime: SETTLEMENT TO OPERATOR) — 0 when the week
  // is owed to the carrier (owedToCarrier > 0).
  deposited: number;
  owedToCarrier: number;
  miles: number | null;
  loadedMiles: number | null;
  emptyMiles: number | null;
  perDiemDays: number;
  // Labeled "estimate" wherever it is shown.
  estimatedProfit: number;
  source: 'prime_statement' | 'printed_totals';
};

// IMPORT GATE FIX 1.2 (owner 2026-11-03): the failing check and its two
// numbers: what the statement PRINTED, and what the other printed figures
// add up to (or the other printed reading). Amounts or dates only, never
// any bank digits.
export type GateFailDetail = { check: string; printed: number | string; read: number | string };

// lineCauses: only when lineDetails is 'mismatch' — every failed group,
// named reason and line-total issue, not only the largest (stage 3a,
// owner 2026-11-25). Saved as settlements.statement.lineDetailsCauses.
export type SettlementGateResult =
  | { status: 'pass'; headline: GateHeadline; lineDetails: 'match' | 'mismatch'; lineDifference: number | null; lineCauses?: LineDetailsCause[] }
  | { status: 'fail'; reason: GateFailReason; failures: string[]; details?: GateFailDetail[] }
  | {
      status: 'needs_date';
      headline: GateHeadline;
      lineDetails: 'match' | 'mismatch';
      lineDifference: number | null;
      lineCauses?: LineDetailsCause[];
      dateCheck: SettlementDateCheck;
    };

const PREVIEW_ID = 'gate-preview';
const r2 = (n: number) => Math.round(n * 100) / 100;

// Prime date issues that mean two printed dates disagree (a misread):
// re-read, then fail. Everything else is only unusual and is asked.
const PRIME_MISREAD_DATE_ISSUES: DateIssue[] = ['unreadable', 'print_gap', 'statement_week_differs', 'pdf_created_far', 'pages_differ'];

function fail(reason: GateFailReason, failures: string[] = [], details: GateFailDetail[] = []): SettlementGateResult {
  return { status: 'fail', reason, failures: failures.length > 0 ? failures : [reason], ...(details.length > 0 ? { details } : {}) };
}

function checkDetail(c: StatementCheck): GateFailDetail {
  const check = c.id === 'mergeConflict' && c.path ? c.path : c.id;
  return { check, printed: c.expectedText ?? c.expected, read: c.actualText ?? c.actual };
}

function issueDetail(i: ReconciliationIssue): GateFailDetail | null {
  if (i.type === 'netDueMismatch' || i.type === 'depositMismatch' || i.type === 'excessMileTireMismatch') return { check: i.type, printed: r2(i.stated), read: r2(i.computed) };
  if (i.type === 'wageIdentityMismatch') return { check: i.check, printed: r2(i.stated), read: r2(i.computed) };
  if (i.type === 'zeroNetNonzeroGross') return null;
  return { check: i.type, printed: r2(i.stated), read: r2(i.summed) };
}

function detailsOf(issues: ReconciliationIssue[], types: string[]): GateFailDetail[] {
  return issues
    .filter((i) => types.includes(i.type))
    .map(issueDetail)
    .filter((d): d is GateFailDetail => d != null);
}

function milesOf(extraction: Extraction, statementMiles: number | null) {
  const s = extraction.settlement!;
  const split = readMilesSplit({ carrier: s.carrier, loads: s.loads, milesLines: s.milesLines });
  // A printed 0 (TOTAL MILES 0/0/0, no load) is 0 miles, never "—".
  const read = statementMiles != null && statementMiles > 0 ? statementMiles : num(s.totalMiles) > 0 ? num(s.totalMiles) : (split.total ?? (statementMiles === 0 ? 0 : null));
  const perDiem = Number.isFinite(s.perDiemDays as number) ? Math.max(0, Math.min(7, Math.round(s.perDiemDays as number))) : defaultPerDiemDaysForMiles(read ?? 0);
  return { miles: read, loadedMiles: split.loaded, emptyMiles: split.empty, perDiemDays: perDiem };
}

export function evaluateSettlementGate(
  extraction: Extraction | null | undefined,
  options: { importDate: string; carrierCodes?: CarrierCode[] }
): SettlementGateResult | null {
  if (!extraction || extraction.docType !== 'settlement' || !extraction.settlement) return null;
  const s = extraction.settlement;
  const prime = isPrimeCarrier(s.carrier);
  const issues = checkSettlementReconciliation(extraction).issues;
  const issueTypes = issues.map((i) => i.type);
  const dateCheck = checkSettlementDates(settlementDateInputsOf(extraction), options.importDate);
  // R1 (2026-11-03): the date parsed from the printed text wins over the
  // model's own reading; a date the owner confirmed wins over both.
  const weekEnding = (s.dateConfirmed ? s.weekEnding : dateCheck.weekEnding || s.weekEnding) || null;
  const dateOk = isDateGateSatisfied(dateCheck, weekEnding, s.dateConfirmed);

  const check = prime ? buildPrimeStatementCheck(extraction) : null;
  // A Prime read without the Statement of Income and Expense (a photo of
  // the settlement page only) is checked like any other carrier: printed
  // totals + line items — but only when no content page went unread
  // (a statement page that failed to read is a re-read, then a fail).
  // A content page that failed after its retries (owner 2026-11-03, "p3
  // unreadable"): say which page and why, and do not evaluate a statement
  // check on a block that is missing a page (variableCosts would report a
  // false difference). It fails the week when the missing page is a
  // statement page, when there is no statement to check (the line route
  // needs every line page), or when the statement check fails anyway. A
  // settlement-side line page missing next to a statement that passes
  // still goes to Certify, "line items incomplete" (owner 2026-10-31).
  const pagesRead = statementPagesOf(extraction);
  const missingPages = pagesRead?.incomplete ?? [];
  const pageFail = () =>
    fail(
      'page_not_read',
      missingPages.map((p) => `page_${p.page}`),
      missingPages.map((p) => ({ check: 'page', printed: p.page, read: p.detail ?? p.cause ?? 'unknown_cause' }))
    );
  if (missingPages.length > 0 && (!check || missingPages.some((p) => p.kind === 'statement') || !check.gatePassed)) return pageFail();
  if (check) {
    if (!check.gatePassed) {
      // Only printed-total identities can fail the gate (part 1.1).
      const failedChecks = check.checks.filter(
        (c) => !c.passed && c.id !== 'milesMatch' && c.id !== 'grossMatches' && !LINE_SUM_CHECKS.includes(c.id)
      );
      const failed = failedChecks.map((c) => c.id);
      const details = failedChecks.map(checkDetail);
      if (failed.includes('statementWeekEnding')) return fail('date_mismatch', failed, details);
      return failed.length > 0 ? fail('statement_check_failed', failed, details) : fail('statement_not_read', (check.gateMissing ?? []).map(String));
    }
    const grossCheck = check.checks.find((c) => c.id === 'grossMatches' && !c.passed);
    if (grossCheck) return fail('gross_differs', ['grossMatches'], [checkDetail(grossCheck)]);
    // Stage 5a: the two printed EXCESS MILE/TIRE figures disagree (named;
    // printed = accounts page, read = recap).
    if (issueTypes.includes('excessMileTireMismatch')) return fail('net_due_differs', ['excessMileTireMismatch'], detailsOf(issues, ['excessMileTireMismatch']));
    if (issueTypes.includes('netDueMismatch')) return fail('net_due_differs', ['netDueMismatch'], detailsOf(issues, ['netDueMismatch']));
    // The printed wage subtotals are printed-total identities too.
    if (issueTypes.includes('wageIdentityMismatch')) return fail('net_due_differs', ['wageIdentityMismatch'], detailsOf(issues, ['wageIdentityMismatch']));
    if (issueTypes.includes('depositMismatch')) return fail('deposit_differs', ['depositMismatch'], detailsOf(issues, ['depositMismatch']));
    if (issueTypes.includes('zeroNetNonzeroGross')) return fail('missing_fields', ['netDue']);
    if (!dateOk && dateCheck.issues.some((i) => PRIME_MISREAD_DATE_ISSUES.includes(i))) {
      return fail(dateCheck.issues.includes('unreadable') ? 'date_unreadable' : 'date_mismatch', dateCheck.issues);
    }

    const statement = buildSettlementStatement(extraction, { savedFlagged: false, priorLabelsSeen: new Set() });
    const week = statementWeekOf({ id: PREVIEW_ID, statement });
    // Named, never generic (owner 2026-11-13): the week could not be built
    // from the statement's TOTAL REVENUE / TOTAL STATEMENT.
    if (!week) return fail('statement_not_read', ['statementWeek']);
    const deposit = settlementDeposit({ statement });
    const groups = buildPrimeGroupChecks(extraction);
    // Statement lines that do not add up to their PRINTED block total are
    // line details too (part 1.1): never a block, only the quiet note.
    // A block subtotal that did not tie while the printed totals did
    // (priority of evidence, owner 2026-11-03) is a line-details note too.
    const softFailed = (id: StatementCheck['id']) => LINE_SUM_CHECKS.includes(id) || (!!check.printedTotalsTie && SUBTOTAL_CHECKS.includes(id));
    const lineSumDiffs = check.checks.filter((c) => softFailed(c.id) && !c.passed).map((c) => r2(c.expected - c.actual));
    const issueDifference = lineDetailsDifference({ issues, groups });
    const allDiffs = [...lineSumDiffs, ...(issueDifference != null ? [issueDifference] : [])];
    const difference = allDiffs.length > 0 ? allDiffs.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a)) : null;
    const loads = splitPrimeLoads(extraction);
    const mismatch = difference != null || (loads != null && loads.loads.length > 0 && loads.matches === false) || missingPages.length > 0;
    const headline: GateHeadline = {
      weekEnding,
      carrier: s.carrier ?? null,
      revenue: r2(week.gross),
      netDue: statement.printed.netDue,
      deposited: r2(deposit.deposited),
      owedToCarrier: r2(deposit.owedToCarrier),
      ...milesOf(extraction, check.totals.miles ?? null),
      estimatedProfit: r2(week.gross - week.expenses),
      source: 'prime_statement',
    };
    const lineDetails = mismatch ? 'mismatch' : 'match';
    const causes = mismatch
      ? {
          lineCauses: [
            ...check.checks
              .filter((c) => softFailed(c.id) && !c.passed)
              .map((c): LineDetailsCause => ({ kind: 'statement_line_sum', check: c.id, difference: r2(c.expected - c.actual) })),
            ...issues.flatMap((i): LineDetailsCause[] => {
              const d = issueDifferenceOf(i);
              return d == null ? [] : [{ kind: 'issue', type: i.type, difference: r2(d) }];
            }),
            ...(groups ?? [])
              .filter((g) => !g.passed)
              .map((g): LineDetailsCause => ({ kind: 'group', group: g.group, difference: g.difference, ...(g.reasons?.length ? { reasons: [...g.reasons] } : {}) })),
            ...(loads != null && loads.loads.length > 0 && loads.matches === false
              ? [
                  (loads.failures.length > 0
                    ? {
                        kind: 'loads',
                        difference: null,
                        reasons: [...new Set(loads.failures.map((f) => f.reason))],
                        orders: loads.failures.map((f) => f.order),
                      }
                    : {
                        kind: 'loads',
                        difference: loads.statementRevenue != null ? r2(loads.loadRevenue + loads.adjustmentTotal - loads.statementRevenue) : null,
                      }) as LineDetailsCause,
                ]
              : []),
            ...missingPages.map((p): LineDetailsCause => ({ kind: 'page_not_read', page: p.page })),
          ],
        }
      : {};
    if (!dateOk) return { status: 'needs_date', headline, lineDetails, lineDifference: difference, ...causes, dateCheck };
    return { status: 'pass', headline, lineDetails, lineDifference: difference, ...causes };
  }

  // Other carriers.
  const printed = printedTotalsOf(extraction);
  // Named, never generic (owner 2026-11-13): which printed total is missing.
  const notPrinted = (['grossRevenue', 'netDue', 'totalDeductions'] as const).filter((k) => printed[k] == null);
  if (printed.grossRevenue == null && printed.totalDeductions == null && printed.netDue == null) return fail('totals_not_printed', [...notPrinted]);
  if (printed.grossRevenue == null || printed.netDue == null || issueTypes.includes('zeroNetNonzeroGross')) {
    return fail('missing_fields', notPrinted.length > 0 ? notPrinted.filter((k) => k !== 'totalDeductions') : ['netDue']);
  }
  if (printed.totalDeductions == null) return fail('totals_not_printed', ['totalDeductions']);
  if (!printedTotalsMatch(printed) || issueTypes.includes('netDueMismatch') || issueTypes.includes('wageIdentityMismatch')) {
    const reimbursements = printed.reimbursements ?? printed.reimbursementLines ?? 0;
    return fail('totals_differ', issueTypes, [
      { check: 'netDue', printed: printed.netDue, read: r2(printed.grossRevenue + reimbursements - printed.totalDeductions - (printed.wages ?? 0)) },
    ]);
  }
  if (issueTypes.includes('depositMismatch')) return fail('deposit_differs', ['depositMismatch'], detailsOf(issues, ['depositMismatch']));
  // Other carriers (and a Prime week read without its statement page):
  // profit comes from these line items (the line route), so they must add
  // up here. The Prime statement gate above never blocks on summed lines.
  const lineIssues = issueTypes.filter((t) => t === 'deductionsMismatch' || t === 'revenueLinesMismatch' || t === 'reimbursementLinesMismatch' || t === 'wageLinesMismatch');
  if (lineIssues.length > 0) return fail('lines_differ', lineIssues, detailsOf(issues, lineIssues));
  if (dateCheck.issues.includes('unreadable') && !dateOk) return fail('date_unreadable', dateCheck.issues);

  const deposit = settlementDeposit({ statement: { printed } as never });
  const headline: GateHeadline = {
    weekEnding,
    carrier: s.carrier ?? null,
    revenue: printed.grossRevenue,
    netDue: printed.netDue,
    deposited: r2(deposit.deposited),
    owedToCarrier: r2(deposit.owedToCarrier),
    ...milesOf(extraction, null),
    estimatedProfit: r2(lineRouteProfit(extraction, options.carrierCodes ?? [])),
    source: 'printed_totals',
  };
  if (!dateOk) return { status: 'needs_date', headline, lineDetails: 'match', lineDifference: null, dateCheck };
  return { status: 'pass', headline, lineDetails: 'match', lineDifference: null };
}

// The plain one-sentence reason shown on the COULD NOT READ card.
export const GATE_FAIL_REASON_KEY: Record<GateFailReason, string> = {
  page_not_read: 'importFlow.reason.pageNotRead',
  statement_not_read: 'importFlow.reason.statementNotRead',
  statement_check_failed: 'importFlow.reason.statementCheckFailed',
  gross_differs: 'importFlow.reason.grossDiffers',
  net_due_differs: 'importFlow.reason.netDueDiffers',
  deposit_differs: 'importFlow.reason.depositDiffers',
  date_mismatch: 'importFlow.reason.dateMismatch',
  date_unreadable: 'importFlow.reason.dateUnreadable',
  missing_fields: 'importFlow.reason.missingFields',
  totals_not_printed: 'importFlow.reason.totalsNotPrinted',
  totals_differ: 'importFlow.reason.totalsDiffer',
  lines_differ: 'importFlow.reason.linesDiffer',
};

// Automatic re-reads before COULD NOT READ is shown (spec 2.1).
export const MAX_AUTO_REREADS = 2;

// IMPORT GATE FIX 1.3 (owner 2026-11-03): an automatic re-read costs money,
// so only the pages that feed the failing check are read again. Pages are
// found by the KIND each one was classified as, never by page number:
//   statement-only checks      -> the statement pages;
//   payout, dates, gross       -> statement + settlement-side pages;
//   net due, totals, lines     -> the settlement-side pages;
//   a content page not read    -> that page.
// pages null = the pages cannot be told apart: every content page is read
// again (the behaviour before this fix). `reason` is logged with the re-read.
export type RereadRequest = { pages: number[] | null; reason: string };

const STATEMENT_ONLY_CHECKS = new Set(['variableCosts', 'operatingExpenses', 'statementTotal', 'totalCashFlow', 'settlementToOperator']);

export function rereadRequestFor(gate: SettlementGateResult | null, extraction: Extraction | null | undefined): RereadRequest | null {
  if (!gate || gate.status !== 'fail') return null;
  const reason = `${gate.reason}: ${gate.failures.join(', ')}`;
  const map = Array.isArray(extraction?.pageMap) ? extraction!.pageMap! : [];
  const content = map.filter((p) => p.role === 'content');
  const statementPages = content.filter((p) => p.kind === 'statement').map((p) => p.page);
  const settlementSide = content.filter((p) => p.kind !== 'statement').map((p) => p.page);
  const unread = content.filter((p) => p.status !== 'read').map((p) => p.page);
  let pages: number[];
  let needsStatementPages = true;
  if (gate.reason === 'page_not_read') return { pages: unread.length > 0 ? unread : null, reason };
  if (gate.reason === 'statement_not_read') pages = unread.length > 0 ? unread : statementPages;
  else if (gate.reason === 'statement_check_failed') {
    // MISSING-LINE DETECTION (owner 2026-11-03): a block that does not add
    // up names its missing template labels and the page(s) it is printed
    // on; only those pages are read again.
    const blocks = diagnosePrimeBlocks(extraction);
    const blockPages = [...new Set(blocks.flatMap((b) => b.pages))];
    if (blockPages.length > 0 && gate.failures.every((f) => STATEMENT_ONLY_CHECKS.has(f) || f.startsWith('section_'))) {
      const blockReason = `${reason} · ${blocks.map(blockDiagnosisLine).join(' · ')}`.slice(0, 200);
      return { pages: [...new Set([...blockPages, ...unread])].sort((a, b) => a - b), reason: blockReason };
    }
    pages = gate.failures.every((f) => STATEMENT_ONLY_CHECKS.has(f)) ? statementPages : [...statementPages, ...settlementSide];
  } else if (gate.reason === 'gross_differs' || gate.reason === 'deposit_differs' || gate.reason === 'date_mismatch' || gate.reason === 'date_unreadable') {
    pages = [...statementPages, ...settlementSide];
  } else {
    pages = settlementSide;
    needsStatementPages = false;
  }
  if (unread.length > 0 && gate.reason !== 'statement_not_read') pages = [...pages, ...unread];
  const unique = [...new Set(pages)].sort((a, b) => a - b);
  if (unique.length === 0 || (needsStatementPages && statementPages.length === 0)) return { pages: null, reason };
  return { pages: unique, reason };
}

// What the import screen does with a reading (spec 2.1/2.2):
//   pass + lines match  -> the CHECK AND CERTIFY card;
//   needs_date          -> the card, with the one date question;
//   fail                -> re-read automatically (up to 2 times), then
//                          COULD NOT READ;
//   pass + line details differ -> re-read the line pages (up to 2 times),
//                          then the card (saved without the line rows).
export type ImportStep = 'certify' | 'reread' | 'could_not_read';

export function nextImportStep(gate: SettlementGateResult | null, rereadsDone: number): ImportStep {
  if (!gate) return 'certify';
  const canReread = rereadsDone < MAX_AUTO_REREADS;
  if (gate.status === 'fail') return canReread ? 'reread' : 'could_not_read';
  // Line details never gate anything (import reliability item 2): a week
  // whose statement passed goes to Certify; differing line rows are not
  // stored and the week shows the quiet 'Line details were not saved' line.
  return 'certify';
}

// A re-read can come back worse than the reading before it. The best one
// so far is kept: pass with matching lines > pass with differing lines >
// needs a date answer > fail.
export function gateRank(gate: SettlementGateResult | null): number {
  if (!gate) return 0;
  if (gate.status === 'fail') return 0;
  const lines = gate.lineDetails === 'match' ? 1 : 0;
  return gate.status === 'pass' ? 3 + lines : 1 + lines;
}

export function pickBetterReading<T>(previous: { reading: T; gate: SettlementGateResult | null } | null | undefined, next: { reading: T; gate: SettlementGateResult | null }) {
  if (!previous) return next;
  return gateRank(next.gate) >= gateRank(previous.gate) ? next : previous;
}

// The gate result kept in documents.parsed_json for audit and routing
// (spec 2.3: "keep the gate result in the data"). Never shown as a label.
export function withGateAudit(extraction: Extraction, gate: SettlementGateResult): Extraction {
  const audit =
    gate.status === 'fail'
      ? { status: gate.status, reason: gate.reason, failures: gate.failures, ...(gate.details ? { details: gate.details } : {}) }
      : { status: gate.status, lineDetails: gate.lineDetails, lineDifference: gate.lineDifference, ...(gate.lineCauses ? { lineCauses: gate.lineCauses } : {}) };
  return { ...extraction, settlementGate: audit };
}

// "Not certified [Certify]" on a week saved before batch D2: the same
// headline card, built from the stored numbers (never re-read).
export function headlineFromSettlement(
  s: {
    week_ending: string;
    carrier: string | null;
    gross: number;
    net: number;
    miles: number | null;
    loaded_miles?: number | null;
    empty_miles?: number | null;
    per_diem_days?: number | null;
    statement?: import('./settlementStatement').SettlementStatement | null;
  },
  estimatedProfit: number
): GateHeadline {
  const deposit = settlementDeposit({ net: s.net, statement: s.statement ?? null });
  return {
    weekEnding: s.week_ending,
    carrier: s.carrier,
    revenue: r2(Number(s.gross ?? 0)),
    netDue: s.statement?.printed?.netDue ?? Number(s.net ?? 0),
    deposited: r2(deposit.deposited),
    owedToCarrier: r2(deposit.owedToCarrier),
    miles: s.miles != null && Number(s.miles) > 0 ? Number(s.miles) : s.loaded_miles === 0 && s.empty_miles === 0 ? 0 : null,
    loadedMiles: s.loaded_miles ?? null,
    emptyMiles: s.empty_miles ?? null,
    perDiemDays: Number(s.per_diem_days ?? 0),
    estimatedProfit: r2(estimatedProfit),
    source: s.statement?.source ?? 'printed_totals',
  };
}

// The two quiet lines on settlement detail (batch D2 2.2/2.4), from the
// stored statement and the week's document (parsed_json.pageMap):
//   "Line details were not saved because they did not match your
//    statement. [Try reading them again]"  -> the content pages;
//   "Attachments: N saved, M read [Read]"  -> up to 12 unread pages.
export const ATTACHMENT_READ_CAP = 12;

export function weekQuietLines(
  statement: { linesNotSaved?: boolean } | null | undefined,
  parsedJson: Record<string, unknown> | null | undefined
): { linesNotSaved: boolean; contentPages: number[]; attachments: { saved: number; read: number; unreadPages: number[] } | null } {
  const map = Array.isArray(parsedJson?.pageMap) ? (parsedJson!.pageMap as { page: number; role: string; status: string }[]) : [];
  const contentPages = map.filter((p) => p.role === 'content').map((p) => p.page);
  const attachmentPages = map.filter((p) => p.role === 'attachment' || p.role === 'stored');
  const read = attachmentPages.filter((p) => p.role === 'attachment' && p.status === 'read');
  const unreadPages = attachmentPages.filter((p) => !(p.role === 'attachment' && p.status === 'read')).map((p) => p.page).slice(0, ATTACHMENT_READ_CAP);
  return {
    linesNotSaved: !!statement?.linesNotSaved,
    contentPages,
    attachments: attachmentPages.length > 0 ? { saved: attachmentPages.length, read: read.length, unreadPages } : null,
  };
}
