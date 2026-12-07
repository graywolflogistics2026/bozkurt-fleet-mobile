import type { Extraction } from './types';
import { parseAmount, printedTotal, sumAmounts } from './amount';
import { isPrimeCarrier } from './primeOperatingStatement';
import { statementYtdRows } from './ytdContinuity';
import { parseInFormat, parsePrimeSettlementDate, pdfCreationDateIso, statementWeekRawOf, type DateFormat } from './printedDates';
import { readPrimeEscrow } from './primeEscrow';
import { splitPrimeLoads } from './primeLoads';
import { primeZeroRevenueWeek } from './primeZeroRevenue';
import { primeFundsOf } from './primeFunds';
import { labeledStatementTotals, STATEMENT_TOTAL_FIELDS } from './statementTotalLabels';
import {
  STATEMENT_SECTIONS,
  classifyStatementLine,
  isStatementSubtotalLabel,
  normalizeStatementLabel,
  canonicalStatementLabel,
  statementInfoRow,
  type StatementInfoRow,
  type StatementLine,
  type StatementReviewReason,
  type StatementSection,
} from './primeStatementLines';

// PRIME STATEMENT AS SOURCE + SOURCE LABELS (owner decision 2026-10-13,
// docs/decisions/prime-statement-source.md). What is saved in
// `settlements.statement` (docs/PENDING_SQL.md §77) for every imported
// settlement, so the KPI engine reads typed figures, never parsed_json:
//   - `printed`: the statement's own printed totals (every carrier) — the
//     source of the "Totals match" label;
//   - `prime`: Prime's Statement of Income and Expense, ONLY when that
//     page was actually extracted from a Prime statement (carrier gate) —
//     every line signed as printed, every printed subtotal, the self-check
//     results. The Prime route is used only when `source` is
//     'prime_statement' AND the self-check passed AND the week was not
//     saved past a failing check ("Save anyway, flagged needs-review").

export type PrimeStatementTotals = {
  totalFreightRevenue: number | null;
  totalOtherRevenue: number | null;
  totalRevenue: number | null;
  totalFuelOilTax: number | null;
  totalRepair: number | null;
  totalTires: number | null;
  totalMiscellaneous: number | null;
  totalVariableCosts: number | null;
  totalOutOfPocket: number | null;
  totalFixedCost: number | null;
  totalOtherIncomeAndExpense: number | null;
  totalOperatingExpenses: number | null;
  totalStatement: number | null;
  settlementToOperator: number | null;
  directDeposit: number | null;
  miles: number | null;
  // BALANCE FORWARD (owner decision 2026-10-17), signed as printed: the
  // prior week's balance with Prime, settled out of this week's cash.
  // Optional: statements stored before this pass do not carry it.
  priorWeekBalanceForward?: number | null;
  totalCashFlow?: number | null;
};

export type StatementCheckId =
  | 'revenueLines'
  | 'section_fuel_oil_tax'
  | 'section_repair'
  | 'section_tires'
  | 'section_misc'
  | 'section_out_of_pocket'
  | 'section_fixed'
  | 'section_other'
  | 'variableCosts'
  | 'operatingExpenses'
  | 'statementTotal'
  // TOTAL STATEMENT + PRIOR WEEK BALANCE FORWARD = TOTAL CASH FLOW.
  | 'totalCashFlow'
  | 'settlementToOperator'
  | 'directDeposit'
  | 'grossMatches'
  | 'milesMatch'
  // The statement page's week ending = the settlement's week ending.
  | 'statementWeekEnding'
  // Stage 5b R2: a negative week with no cash-flow section and no payout:
  // TOTAL STATEMENT + balance forward = NET AMOUNT DUE UNIT + interest +
  // balance forward (what the owner owes Prime).
  | 'owedToCarrier'
  | 'requiredTotals'
  // Two pages printed different values for the same statement total
  // (page-by-page reading, chunking.ts mergeConflicts) — never trusted.
  | 'mergeConflict';

// CORE SELF-CHECKS (owner decision 2026-10-13, 17-page stall redesign
// amendment 1): these three can never be skipped. If a number one of them
// needs was not read, the week is NOT statement-backed (Unverified, line
// route, needs-review). Only optional checks (miles, escrow, interest) may
// be skipped when their numbers are missing.
//   grossMatches         TOTAL REVENUE = the settlement's gross
//   operatingExpenses    variable + out of pocket + fixed + other = TOTAL OPERATING EXPENSES
//   settlementToOperator TOTAL REVENUE + TOTAL OPERATING EXPENSES (signed)
//                        + PRIOR WEEK BALANCE FORWARD = SETTLEMENT TO OPERATOR
export const CORE_STATEMENT_CHECKS = ['grossMatches', 'operatingExpenses', 'settlementToOperator'] as const;
export type CoreStatementCheck = (typeof CORE_STATEMENT_CHECKS)[number];

// statementWeekEnding compares dates: expected/actual are then YYYYMMDD
// numbers and expectedText/actualText carry the ISO dates for display.
export type StatementCheck = {
  id: StatementCheckId;
  expected: number;
  actual: number;
  passed: boolean;
  expectedText?: string;
  actualText?: string;
  // mergeConflict: the field two pages read differently.
  path?: string;
};

// THE GATE (owner decision 2026-10-17, item 6). Every check INSIDE the
// statement — each block's lines = its printed total, variable + fixed +
// other = TOTAL OPERATING EXPENSES, revenue − expenses = TOTAL STATEMENT,
// the cash chain to the deposit — plus statement week ending = settlement
// week ending. All must have run and passed. When the gate passes, profit
// comes from the statement, the settlement's gross is TOTAL REVENUE and
// the deposit SETTLEMENT TO OPERATOR; anything else that differs (miles,
// the AI's header gross, a header total two pages read differently, the
// line items) only WARNS: amber + needs-review, Save works.
//
// IMPORT GATE FIX (owner 2026-11-03, part 1.1): every identity that blocks
// uses PRINTED totals only. A check that adds up line items (a block's
// lines = its printed total, the revenue lines = TOTAL REVENUE) never
// blocks: it only marks the line details as differing ("line details
// differ by $X"), and profit still ties to the printed block totals
// (statementRoute.ts adds the unread remainder of each block).
export const LINE_SUM_CHECKS: StatementCheckId[] = [
  'revenueLines',
  'section_fuel_oil_tax',
  'section_repair',
  'section_tires',
  'section_misc',
  'section_out_of_pocket',
  'section_fixed',
  'section_other',
];
const WARN_ONLY_CHECKS: StatementCheckId[] = ['milesMatch', 'grossMatches', ...LINE_SUM_CHECKS];
// Block subtotal identities: warnings only when the printed totals tie.
export const SUBTOTAL_CHECKS: StatementCheckId[] = ['variableCosts', 'operatingExpenses'];
export function isGateCheck(check: Pick<StatementCheck, 'id' | 'path'>): boolean {
  if (check.id === 'mergeConflict') return !check.path || check.path.startsWith('settlement.operating.');
  return !WARN_ONLY_CHECKS.includes(check.id);
}

// Totals the gate needs read; missing -> the gate fails (never skipped).
export type GateMissing = 'netDue' | 'totalRevenue' | 'totalOperatingExpenses' | 'totalStatement' | 'settlementToOperator' | 'variableCosts' | 'fixedCost' | 'statementWeekEnding';

export type PrimeStatementCheckResult = {
  lines: StatementLine[];
  totals: PrimeStatementTotals;
  checks: StatementCheck[];
  // Every check that ran passed. A failed check blocks Save (with "Save
  // anyway, flagged needs-review").
  passed: boolean;
  // Core checks that could not run because a number they need was not
  // read. Does not block Save, but the week is not statement-backed.
  coreMissing: CoreStatementCheck[];
  // THE GATE (item 6). Optional: statements stored before 2026-10-17 lack
  // it and keep the old rule (passed + no core missing).
  gatePassed?: boolean;
  gateMissing?: GateMissing[];
  // Failed checks outside the gate — warnings only.
  warnings?: StatementCheck[];
  // TOTAL CASH FLOW < 0: the owner owes the carrier (owner 2026-11-03).
  negativeWeek?: boolean;
  // The printed totals tie among themselves (priority of evidence).
  printedTotalsTie?: boolean;
};

export type DepositSource = 'direct_deposit' | 'settlement_to_operator' | 'net_due';

// IMPORT GATE FIX part 2.1: how Prime paid the week out, from the recap's
// payout line under whatever label it printed (DIRECT DEPOSIT TO BANK =
// bank, AMOUNT LOADED ON CARD = card, anything else = other).
export type PayoutMethod = 'bank' | 'card' | 'other';
export function asPayoutMethod(v: unknown): PayoutMethod | null {
  return v === 'bank' || v === 'card' || v === 'other' ? v : null;
}
// From the printed label when the reading carries it.
export function payoutMethodOfLabel(label: string | null | undefined): PayoutMethod | null {
  const l = (label ?? '').toUpperCase();
  if (!l.trim()) return null;
  if (/\bCARD\b/.test(l)) return 'card';
  if (/\bBANK\b|DIRECT DEPOSIT|\bACH\b/.test(l)) return 'bank';
  return 'other';
}

export type PrintedTotals = {
  grossRevenue: number | null;
  reimbursements: number | null;
  reimbursementLines: number;
  totalDeductions: number | null;
  netDue: number | null;
  // BANK DEPOSIT IS READ, NEVER COMPUTED (owner decision 2026-10-13): the
  // printed deposit (Prime: DIRECT DEPOSIT TO BANK, else SETTLEMENT TO
  // OPERATOR), else the printed net due (labeled "Net due"). Stored as
  // printed — an amount only, never any bank digits.
  deposit: number | null;
  depositSource: DepositSource | null;
  // Part 2.1: bank / card / other — null when not printed or not read.
  payoutMethod?: PayoutMethod | null;
  // Interest the carrier paid this week (Prime's INTEREST INCOME FROM
  // DEPOSIT line), for the deposit check: net due + interest = deposit.
  interestIncome: number;
  // BALANCE FORWARD (owner decision 2026-10-17): Prime's PRIOR WEEK
  // BALANCE FORWARD, signed as printed (negative = the owner owed Prime),
  // and every interest line signed (income +, INTEREST EXPENSE ON OVER
  // DRAW −). Deposit identity: net due + balance forward + interest
  // = deposit. Optional: statements stored before this pass lack them.
  balanceForward?: number;
  interestNet?: number;
  // WAGE IDENTITY (round 2 item G): TOTAL WAGE EXPENSE (else the wage
  // lines); 0 when no WAGE EXPENSE section is printed. Optional: absent on
  // statements stored before it (= 0).
  wages?: number;
  // Prime lease weeks (2026-12-06): EXCESS MILE/TIRE AMOUNT, signed as
  // printed. Written at save (aiImportSave.ts), read only by the
  // line-vs-statement cross-check (src/stats/primeAccrualCrossCheck.ts).
  excessMileTire?: number;
};

export type SettlementStatement = {
  version: 1;
  source: 'prime_statement' | 'printed_totals';
  printed: PrintedTotals;
  prime: (PrimeStatementCheckResult & { prReimbursementTotal: number }) | null;
  // Saved past a failing check — profit then comes from the line route
  // and the week is never "Verified".
  savedFlagged: boolean;
  // Why this week was flagged needs-review at import (first appearances
  // of D3/D7 lines, unknown labels, an unmatched personal payment, a core
  // check that could not run, pages that were not read).
  reviewReasons: { reason: StatementReviewReason; label: string }[];
  // RESUMABLE IMPORT JOBS (owner decision 2026-10-13): pages of this
  // week's PDF that were not read. `incomplete` = settlement/statement
  // pages that failed ("line items incomplete"); `unread` = pages kept in
  // the stored PDF without being read (attachments past the cap, delivery
  // receipts, pages past the 40-page cap, attachment pages that failed).
  pages?: StatementPages | null;
  // PRINTED DATES (owner decision 2026-10-29): the date texts as printed,
  // the statement week ending parsed YY/MM/DD (the "Needs a date check"
  // list compares week_ending with it), and the confirmed format for a
  // carrier whose dates were ambiguous (remembered for the next import).
  dates?: StatementDates | null;
  // The unit printed on the statement (one carrier account per unit).
  unit?: string | null;
  // HELD BY CARRIER (owner decision 2026-10-29, primeEscrow.ts).
  escrow?: import('./primeEscrow').PrimeEscrow | null;
  // R2 YTD CONTINUITY (2026-11-03): each TOTAL/recap row's WEEKS and YTD,
  // for the informational Diagnostics line (ytdContinuity.ts). Optional.
  ytd?: import('./ytdContinuity').YtdRow[] | null;
  // Stage 5c-1 (2026-12-06): Prime's fund rows as read (primeFunds.ts).
  // Informational only; no number reads them. Optional.
  funds?: import('./primeFunds').PrimeFunds | null;
  // Each TOTAL/recap row's LTD cell as printed (2026-12-06), written at
  // save by the app (src/stats/primeHeldFunds.ts statementLtdRows()), for
  // the Home tire-fund tie. Optional; weeks saved before have none.
  ltd?: { label: string; ltd: number }[] | null;
  // SIMPLE IMPORT FLOW (batch D2 2.2): the statement passed the gate but
  // its line details did not reconcile, so no line rows were stored.
  linesNotSaved?: boolean;
  // Every reason the line details did not reconcile (stage 3a, owner
  // 2026-11-25), not only the largest difference: set with linesNotSaved.
  lineDetailsCauses?: LineDetailsCause[] | null;
};

// One reason a week's line details did not reconcile with its passed
// statement (settlementGate.ts lineCauses). jsonb only, no column.
export type LineDetailsCause =
  | { kind: 'group'; group: string; difference: number; reasons?: string[] }
  | { kind: 'issue'; type: string; difference: number }
  | { kind: 'statement_line_sum'; check: string; difference: number }
  // Stage 2: the loads check's difference, or its named failures (with the
  // order numbers kept; null = a load with no order number).
  | { kind: 'loads'; difference: number | null; reasons?: string[]; orders?: (string | null)[] }
  | { kind: 'page_not_read'; page: number };

export type StatementDates = {
  settlementDateRaw: string | null;
  printDateRaw: string | null;
  statementWeekEndingRaw: string | null;
  printedWeekEnding: string | null;
  pdfCreationDate: string | null;
  format: DateFormat | null;
  confirmedBy: 'user' | 'remembered_format' | null;
};

export type StatementPages = {
  total: number;
  incomplete: { page: number; kind: string; cause?: string; detail?: string }[];
  unread: { page: number; kind: string }[];
};

const DOLLAR_TOLERANCE = 1.0;
const MILES_TOLERANCE = 1;

const SECTION_TOTAL_KEY: Record<StatementSection, Exclude<keyof PrimeStatementTotals, 'priorWeekBalanceForward' | 'totalCashFlow'>> = {
  revenue: 'totalRevenue',
  fuel_oil_tax: 'totalFuelOilTax',
  repair: 'totalRepair',
  tires: 'totalTires',
  misc: 'totalMiscellaneous',
  out_of_pocket: 'totalOutOfPocket',
  fixed: 'totalFixedCost',
  other: 'totalOtherIncomeAndExpense',
};

function asSection(v: unknown): StatementSection | null {
  return typeof v === 'string' && (STATEMENT_SECTIONS as string[]).includes(v) ? (v as StatementSection) : null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// Prime's operating-statement page as read by the AI, self-checked at
// TOTAL level. Null when the carrier is not Prime or no statement lines
// were extracted (carrier gate: a null/unknown carrier never selects it).
export function buildPrimeStatementCheck(extraction: Extraction | null | undefined): PrimeStatementCheckResult | null {
  if (!extraction || extraction.docType !== 'settlement' || !extraction.settlement) return null;
  const s = extraction.settlement;
  if (!isPrimeCarrier(s.carrier)) return null;
  const op = s.operating;
  const rawLines = op?.lines ?? [];
  if (!op || rawLines.length === 0) return null;

  const lines: StatementLine[] = [];
  // Non-dollar rows the AI copied into the line list (MILES, PRIOR WEEK
  // BALANCE FORWARD, ...) never enter a section sum; their value is used
  // only when the dedicated field was not read.
  const infoRows: Partial<Record<StatementInfoRow, number>> = {};
  for (const l of rawLines) {
    const section = asSection(l.section);
    const amount = parseAmount(l.amount);
    const label = (l.label ?? '').trim();
    if (!section || !label || !Number.isFinite(amount) || isStatementSubtotalLabel(label)) continue;
    const info = statementInfoRow(label);
    if (info) {
      if (infoRows[info] == null) infoRows[info] = amount;
      continue;
    }
    lines.push({ section, label, amount });
  }
  if (lines.length === 0) return null;

  // A printed total, signed as printed. 0 is a legitimate printed value
  // for a subtotal only when it was actually printed — the schema default
  // is 0 too, so 0 means "not printed" here (null never fails a check).
  const t = (v: unknown) => printedTotal(v);
  // Block totals ONLY from their printed "TOTAL ..." label (owner decision
  // 2026-11-03, statementTotalLabels.ts): never from a regular line.
  const labeledAll = labeledStatementTotals(op, lines);
  const labeled = labeledAll.values;
  const totals: PrimeStatementTotals = {
    totalFreightRevenue: labeled.weekTotalFreightRevenue,
    totalOtherRevenue: labeled.weekTotalOtherRevenue,
    totalRevenue: labeled.weekTotalRevenue,
    totalFuelOilTax: labeled.weekTotalFuelOilTax,
    totalRepair: labeled.weekTotalRepair,
    totalTires: labeled.weekTotalTires,
    totalMiscellaneous: labeled.weekTotalMiscellaneous,
    totalVariableCosts: labeled.weekTotalVariableCosts,
    totalOutOfPocket: labeled.weekTotalOutOfPocket,
    totalFixedCost: labeled.weekTotalFixedCost,
    totalOtherIncomeAndExpense: labeled.weekTotalOtherIncomeAndExpense,
    totalOperatingExpenses: labeled.weekTotalOperatingExpenses,
    totalStatement: labeled.weekTotalStatement,
    settlementToOperator: t(op.settlementToOperator),
    directDeposit: t(op.directDeposit),
    miles: t(op.weekMiles) ?? printedTotal(infoRows.miles),
    priorWeekBalanceForward: signedBalanceForward(t(op.priorWeekBalanceForward) ?? printedTotal(infoRows.balance_forward), labeled.weekTotalCashFlow, labeled.weekTotalStatement),
    totalCashFlow: labeled.weekTotalCashFlow,
  };
  if (totals.settlementToOperator == null) totals.settlementToOperator = printedTotal(infoRows.settlement_to_operator);
  // Stage 5b R1: a zero-revenue week (every printed revenue place .00, no
  // revenue value anywhere, TOTAL STATEMENT = TOTAL OPERATING EXPENSES).
  if (totals.totalRevenue == null && primeZeroRevenueWeek(extraction, totals)) totals.totalRevenue = 0;

  const checks: StatementCheck[] = [];
  const add = (id: StatementCheckId, expected: number | null, actual: number | null, tolerance = DOLLAR_TOLERANCE) => {
    if (expected == null || actual == null) return;
    checks.push({ id, expected: round2(expected), actual: round2(actual), passed: Math.abs(expected - actual) <= tolerance });
  };
  const sectionSum = (section: StatementSection) => lines.filter((l) => l.section === section).reduce((sum, l) => sum + l.amount, 0);
  const hasLines = (section: StatementSection) => lines.some((l) => l.section === section);
  // A block's value for the chain checks: its PRINTED total, else 0 when
  // the block printed nothing at all. A block that has lines but whose
  // total was not read is unknown (null): the chain check that needs it is
  // skipped, never run on summed lines (part 1.1: summed lines never block;
  // part 2.2: a missing printed line skips its check, never fails it).
  const block = (section: StatementSection): number | null => totals[SECTION_TOTAL_KEY[section]] ?? (hasLines(section) ? null : 0);
  const sumBlocks = (...sections: StatementSection[]): number | null => {
    let total = 0;
    for (const section of sections) {
      const v = block(section);
      if (v == null) return null;
      total += v;
    }
    return total;
  };

  add('revenueLines', totals.totalRevenue, hasLines('revenue') ? sectionSum('revenue') : null);
  for (const section of STATEMENT_SECTIONS.filter((x) => x !== 'revenue')) {
    add(`section_${section}` as StatementCheckId, totals[SECTION_TOTAL_KEY[section]], hasLines(section) ? sectionSum(section) : null);
  }
  const variable = sumBlocks('fuel_oil_tax', 'repair', 'tires', 'misc');
  add('variableCosts', totals.totalVariableCosts, variable);
  const variableForChain = totals.totalVariableCosts ?? variable;
  const rest = sumBlocks('out_of_pocket', 'fixed', 'other');
  add('operatingExpenses', totals.totalOperatingExpenses, variableForChain != null && rest != null ? variableForChain + rest : null);
  if (totals.totalRevenue != null && totals.totalOperatingExpenses != null) {
    add('statementTotal', totals.totalStatement, totals.totalRevenue + totals.totalOperatingExpenses);
  }
  const revenuePlusExpenses =
    totals.totalRevenue != null && totals.totalOperatingExpenses != null ? totals.totalRevenue + totals.totalOperatingExpenses : null;
  // BALANCE FORWARD (owner decision 2026-10-17): the cash chain is
  // TOTAL STATEMENT + PRIOR WEEK BALANCE FORWARD = TOTAL CASH FLOW =
  // SETTLEMENT TO OPERATOR = DIRECT DEPOSIT. No balance forward printed
  // -> 0, the chain is the old one.
  const statementTotal = totals.totalStatement ?? revenuePlusExpenses;
  const cashFlow = statementTotal != null ? statementTotal + (totals.priorWeekBalanceForward ?? 0) : null;
  add('totalCashFlow', totals.totalCashFlow ?? null, cashFlow);
  // NEGATIVE WEEK (owner decision 2026-11-03): TOTAL CASH FLOW below 0 means
  // the owner owes Prime; SETTLEMENT TO OPERATOR is printed 0 or blank and
  // no payout line is printed. Owed to carrier = −TOTAL CASH FLOW,
  // deposited = 0. Checks on lines that were not printed are skipped (add()
  // skips a null); a printed one must still tie.
  const cashFlowValue = totals.totalCashFlow ?? cashFlow;
  const negativeWeek = cashFlowValue != null && cashFlowValue < 0;
  add('settlementToOperator', totals.settlementToOperator, cashFlowValue);
  // Stage 5b R2 (owner 2026-12-06): a negative week that prints no cash-flow
  // section, no SETTLEMENT TO OPERATOR and no payout ties the statement to
  // the settlement's printed net due instead: owed to carrier = −TOTAL
  // STATEMENT only when TOTAL STATEMENT (+ balance forward) = NET AMOUNT DUE
  // UNIT + interest (+ balance forward). Net due not read -> gate missing.
  const noCashFlowNegative = negativeWeek && totals.totalCashFlow == null && totals.settlementToOperator == null && totals.directDeposit == null;
  const netDueRead = printedTotal(s.netPay);
  if (noCashFlowNegative && cashFlow != null && netDueRead != null) {
    add('owedToCarrier', cashFlow, netDueRead + printedInterestNetOf(extraction) + (totals.priorWeekBalanceForward ?? 0));
  }
  add('directDeposit', totals.directDeposit, totals.settlementToOperator ?? cashFlowValue);
  add('grossMatches', totals.totalRevenue, printedTotal(s.grossRevenue));
  add('milesMatch', totals.miles, printedTotal(s.totalMiles), MILES_TOLERANCE);
  // The printed text, parsed YY/MM/DD, when it was read; else the older
  // reading's ISO date.
  // R1 (2026-11-03): a reading that has the printed settlement date never
  // uses the model's own ISO dates for this check.
  const statementRawText = statementWeekRawOf(s);
  const settlementRawText = s.settlementDateRaw?.trim() || null;
  // The statement header prints YY/MM/DD; a statement that prints M/D/YY
  // (07/17/26) is read in that order rather than called unreadable.
  const statementWeek = statementRawText
    ? (parsePrimeSettlementDate(statementRawText) ?? parseInFormat(statementRawText, 'MDY'))
    : settlementRawText
      ? null
      : op.weekEnding;
  const settlementWeek = settlementRawText ? parsePrimeSettlementDate(settlementRawText) : s.weekEnding;
  const weekCheck = statementWeekEndingCheck(statementWeek, settlementWeek);
  if (weekCheck) checks.push(weekCheck);

  // A week total two pages filled differently: when the TOTAL lines were
  // read, the field comes from its own TOTAL label only, so the field-level
  // conflict says nothing (07/17: page 1 put the MISCELLANEOUS line 6.50-
  // into the misc total, page 2 the real TOTAL MISCELLANEOUS 10.68). The
  // same TOTAL label printed with two values is still a conflict.
  const byLabelPaths = new Set(labeledAll.byLabel ? STATEMENT_TOTAL_FIELDS.map((f) => `settlement.operating.${f}`) : []);
  for (const conflict of coreMergeConflicts(extraction)) {
    if (byLabelPaths.has(conflict.path)) continue;
    checks.push({ id: 'mergeConflict', expected: round2(conflict.values[0]), actual: round2(conflict.values[1]), passed: false, path: conflict.path });
  }
  for (const conflict of labeledAll.conflicts) {
    checks.push({ id: 'mergeConflict', expected: conflict.values[0], actual: conflict.values[1], passed: false, path: `settlement.operating.${conflict.field}` });
  }

  // A missing core number no longer blocks Save (it used to, as
  // 'requiredTotals'): the week is saved on the line route, Unverified and
  // needs-review (amendment 1).
  const coreMissing = primeCoreMissing(totals, lines, printedTotal(s.grossRevenue), negativeWeek);
  // PRIORITY OF EVIDENCE (owner decision 2026-11-03, week ending 07/24):
  // when the PRINTED totals tie among themselves — TOTAL REVENUE + TOTAL
  // OPERATING EXPENSES = TOTAL STATEMENT, and TOTAL STATEMENT + balance
  // forward = TOTAL CASH FLOW = SETTLEMENT TO OPERATOR = the payout where
  // printed — the headline comes from them and the week is saveable. A
  // block subtotal check (TOTAL VARIABLE COSTS = Σ block totals, TOTAL
  // OPERATING EXPENSES = variable + out of pocket + fixed + other) is then
  // only a line-details warning (07/24: a whole block was not read, its
  // lines AND its TOTAL line, so the variable blocks summed 323.15 short of
  // the printed −5,096.21). It blocks only when the printed totals do NOT
  // tie.
  const ran = (id: StatementCheckId) => checks.find((c) => c.id === id);
  const chainFailed = (['statementTotal', 'totalCashFlow', 'settlementToOperator', 'directDeposit'] as StatementCheckId[]).some((id) => ran(id) && !ran(id)!.passed);
  // The cash link is TOTAL CASH FLOW, SETTLEMENT TO OPERATOR or the payout
  // line (07/17 prints only AMOUNT LOADED ON CARD after TOTAL STATEMENT).
  const printedTotalsTie =
    !!ran('statementTotal')?.passed && !!(ran('totalCashFlow')?.passed || ran('settlementToOperator')?.passed || ran('directDeposit')?.passed) && !chainFailed;
  const blocking = (c: StatementCheck) => isGateCheck(c) && !(printedTotalsTie && SUBTOTAL_CHECKS.includes(c.id));
  const gateMissing = primeGateMissing(totals, lines, weekCheck != null, negativeWeek).filter((m) => !(printedTotalsTie && (m === 'variableCosts' || m === 'fixedCost')));
  if (noCashFlowNegative && netDueRead == null) gateMissing.push('netDue');
  const gatePassed = gateMissing.length === 0 && checks.filter(blocking).every((c) => c.passed);
  const warnings = checks.filter((c) => !blocking(c) && !c.passed);
  return {
    lines,
    totals,
    checks,
    passed: checks.every((c) => c.passed),
    coreMissing,
    gatePassed,
    gateMissing,
    warnings,
    printedTotalsTie,
    ...(negativeWeek ? { negativeWeek } : {}),
  };
}

// PRIOR WEEK BALANCE FORWARD by absolute value, signed from the statement's
// cash-flow lines (owner decision 2026-11-03): the accounts page prints
// "1,202.92", the statement "1,202.92-". When TOTAL CASH FLOW and TOTAL
// STATEMENT were both printed and differ by the balance forward's absolute
// value, the sign is TOTAL CASH FLOW − TOTAL STATEMENT's.
export function signedBalanceForward(bf: number | null, totalCashFlow: number | null, totalStatement: number | null): number | null {
  if (bf == null || totalCashFlow == null || totalStatement == null) return bf;
  const diff = totalCashFlow - totalStatement;
  return Math.abs(Math.abs(diff) - Math.abs(bf)) < 0.01 ? round2(diff) : bf;
}

export function primeGateMissing(totals: PrimeStatementTotals, lines: StatementLine[], weekEndingRead: boolean, negativeWeek = false): GateMissing[] {
  const has = (section: StatementSection) => lines.some((l) => l.section === section);
  const missing: GateMissing[] = [];
  if (totals.totalRevenue == null) missing.push('totalRevenue');
  if (totals.totalOperatingExpenses == null) missing.push('totalOperatingExpenses');
  if (totals.totalStatement == null) missing.push('totalStatement');
  // SETTLEMENT TO OPERATOR is not required (owner 2026-11-13): a missing
  // printed line skips its check, never fails it. The payout line (DIRECT
  // DEPOSIT, AMOUNT LOADED ON CARD) is then checked against TOTAL STATEMENT
  // + balance forward. (negativeWeek kept for callers.)
  void negativeWeek;
  if (totals.totalVariableCosts == null && !(['fuel_oil_tax', 'repair', 'tires', 'misc'] as StatementSection[]).some(has)) missing.push('variableCosts');
  if (totals.totalFixedCost == null && !has('fixed')) missing.push('fixedCost');
  if (!weekEndingRead) missing.push('statementWeekEnding');
  return missing;
}

// The statement page's week ending must be the settlement's (owner
// decision 2026-10-17), EXACTLY (2026-10-29: the year/day-swapped
// tolerance added on 10-17 hid the DD/MM/YY misread and is removed — the
// app now parses the printed YY/MM/DD text itself, printedDates.ts).
// Skipped when either date was not read.
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
export function statementWeekEndingCheck(statementWeekEnding: unknown, settlementWeekEnding: unknown): StatementCheck | null {
  const a = typeof statementWeekEnding === 'string' ? statementWeekEnding.trim() : '';
  const b = typeof settlementWeekEnding === 'string' ? settlementWeekEnding.trim() : '';
  if (!ISO_RE.test(a) || !ISO_RE.test(b)) return null;
  const passed = a === b;
  const asNumber = (iso: string) => Number(iso.replace(/-/g, ''));
  return { id: 'statementWeekEnding', expected: asNumber(a), actual: asNumber(b), passed, expectedText: a, actualText: b };
}

// The core checks (CORE_STATEMENT_CHECKS) that cannot run because a number
// they need was not read. A block (variable, fixed) counts as read when its
// printed total or any of its lines was read.
export function primeCoreMissing(totals: PrimeStatementTotals, lines: StatementLine[], gross: number | null, negativeWeek = false): CoreStatementCheck[] {
  const has = (section: StatementSection) => lines.some((l) => l.section === section);
  const variableRead = totals.totalVariableCosts != null || (['fuel_oil_tax', 'repair', 'tires', 'misc'] as StatementSection[]).some(has);
  const fixedRead = totals.totalFixedCost != null || has('fixed');
  const missing: CoreStatementCheck[] = [];
  if (totals.totalRevenue == null || gross == null) missing.push('grossMatches');
  if (totals.totalOperatingExpenses == null || !variableRead || !fixedRead) missing.push('operatingExpenses');
  if ((totals.settlementToOperator == null && totals.directDeposit == null && !negativeWeek) || totals.totalRevenue == null || totals.totalOperatingExpenses == null) missing.push('settlementToOperator');
  return missing;
}

// Statement totals two pages read differently (chunking.ts mergeConflicts).
const CORE_CONFLICT_PATH = /^settlement\.(grossRevenue|netPay|totalDeductions|depositAmount|reimbursements|operating\.(week[A-Za-z]+|settlementToOperator|directDeposit))$/;
function coreMergeConflicts(extraction: Extraction): { path: string; values: number[] }[] {
  const raw = extraction.mergeConflicts;
  if (!Array.isArray(raw)) return [];
  return raw.filter((c) => typeof c?.path === 'string' && Array.isArray(c.values) && c.values.length >= 2 && CORE_CONFLICT_PATH.test(c.path));
}

// Prime's PR reimbursement lines. Owner decision 2026-11-03 (on 5cb1df0):
// every PR line is the owner's own money in (PERSONAL credit) — there is no
// PR offset any more. The total is still stored (statement.prime
// .prReimbursementTotal) for the audit trail; profit never reads it.
export function prReimbursementTotal(extraction: Extraction): number {
  const items = extraction.settlement?.reimbursementItems ?? [];
  return sumAmounts(
    items.filter((r) => (r.code ?? '').trim().toUpperCase() === 'PR' || (r.ref ?? '').trim().toUpperCase() === 'PR'),
    (r) => r.amount
  );
}

// The printed deposit, in the approved order: the deposit line itself,
// else Prime's SETTLEMENT TO OPERATOR, else the printed net due.
export function printedDepositOf(extraction: Extraction): { deposit: number | null; depositSource: DepositSource | null } {
  const s = extraction.settlement ?? {};
  const prime = isPrimeCarrier(s.carrier);
  const direct = printedTotal(s.depositAmount) ?? (prime ? printedTotal(s.operating?.directDeposit) : null);
  if (direct != null) return { deposit: direct, depositSource: 'direct_deposit' };
  const toOperator = prime ? printedTotal(s.operating?.settlementToOperator) : null;
  if (toOperator != null) return { deposit: toOperator, depositSource: 'settlement_to_operator' };
  const netDue = printedTotal(s.netPay);
  return netDue != null ? { deposit: netDue, depositSource: 'net_due' } : { deposit: null, depositSource: null };
}

// Part 2.1: the payout method as read (operating.payoutMethod or
// settlement.payoutMethod), else from the printed deposit label.
export function printedPayoutMethodOf(extraction: Extraction): PayoutMethod | null {
  const s = extraction.settlement;
  if (!s) return null;
  return asPayoutMethod(s.operating?.payoutMethod) ?? asPayoutMethod(s.payoutMethod) ?? payoutMethodOfLabel(s.totalLabels?.depositAmount);
}

// Interest income printed on a Prime statement page (0 for any other
// carrier, or when no such line is printed).
export function printedInterestIncomeOf(extraction: Extraction): number {
  const s = extraction.settlement;
  if (!s || !isPrimeCarrier(s.carrier)) return 0;
  return round2(
    (s.operating?.lines ?? [])
      .filter((l) => {
        if (asSection(l.section) == null || !l.label) return false;
        const { treatment } = classifyStatementLine({ section: asSection(l.section)!, label: l.label });
        return treatment.kind === 'exclude' && treatment.reason === 'interest_income';
      })
      .reduce((sum, l) => sum + (Number.isFinite(parseAmount(l.amount)) ? parseAmount(l.amount) : 0), 0)
  );
}

// Prime's PRIOR WEEK BALANCE FORWARD, signed as printed (0 for any other
// carrier, or when none is printed).
export function printedBalanceForwardOf(extraction: Extraction): number {
  const s = extraction.settlement;
  if (!s || !isPrimeCarrier(s.carrier)) return 0;
  const labeled = s.operating ? labeledStatementTotals(s.operating, []).values : null;
  const direct = signedBalanceForward(printedTotal(s.operating?.priorWeekBalanceForward), labeled?.weekTotalCashFlow ?? null, labeled?.weekTotalStatement ?? null);
  if (direct != null) return round2(direct);
  const row = (s.operating?.lines ?? []).find((l) => !!l.label && statementInfoRow(l.label) === 'balance_forward');
  const fromRow = row ? parseAmount(row.amount) : NaN;
  return Number.isFinite(fromRow) ? round2(fromRow) : 0;
}

// Every interest line on a Prime statement page, signed as printed:
// INTEREST INCOME FROM DEPOSIT (+) and INTEREST EXPENSE ON OVER DRAW (−).
export function printedInterestNetOf(extraction: Extraction): number {
  const s = extraction.settlement;
  if (!s || !isPrimeCarrier(s.carrier)) return 0;
  return round2(
    (s.operating?.lines ?? [])
      .filter((l) => asSection(l.section) != null && /^INTEREST (INCOME|EXPENSE)\b/.test(normalizeStatementLabel(l.label ?? '')))
      .reduce((sum, l) => sum + (Number.isFinite(parseAmount(l.amount)) ? parseAmount(l.amount) : 0), 0)
  );
}

// The week's wages: the printed TOTAL WAGE EXPENSE, else the wage lines,
// else 0 (no WAGE EXPENSE section = no wages).
export function settlementWagesOf(s: NonNullable<Extraction['settlement']>): number {
  const printed = printedTotal(s.totalWageExpense);
  if (printed != null) return printed;
  return (s.wageItems ?? []).length > 0 ? sumAmounts(s.wageItems, (w) => w.amount) : 0;
}

export function printedTotalsOf(extraction: Extraction): PrintedTotals {
  const s = extraction.settlement ?? {};
  return {
    grossRevenue: printedTotal(s.grossRevenue),
    reimbursements: printedTotal(s.reimbursements),
    reimbursementLines: round2(sumAmounts(s.reimbursementItems, (r) => r.amount)),
    totalDeductions: printedTotal(s.totalDeductions),
    netDue: printedTotal(s.netPay),
    wages: round2(settlementWagesOf(s)),
    ...printedDepositOf(extraction),
    payoutMethod: printedPayoutMethodOf(extraction),
    interestIncome: printedInterestIncomeOf(extraction),
    balanceForward: printedBalanceForwardOf(extraction),
    interestNet: printedInterestNetOf(extraction),
  };
}

// ---------------------------------------------------------------------
// DEPOSITED (owner decision 2026-10-13) — read per week, never computed,
// never a running balance. A week where the owner owes the carrier
// (negative) adds 0 to "Deposited" and shows "Owed to carrier".
// ---------------------------------------------------------------------
export type WeekDeposit = { deposited: number; owedToCarrier: number; source: DepositSource | 'owed_to_carrier' };

export function settlementDeposit(settlement: { net?: number | null; statement?: SettlementStatement | null }): WeekDeposit {
  const printed = settlement.statement?.printed;
  const amount = printed?.deposit ?? printed?.netDue ?? Number(settlement.net ?? 0);
  const source: DepositSource = printed?.depositSource ?? 'net_due';
  if (amount < 0) return { deposited: 0, owedToCarrier: -amount, source: 'owed_to_carrier' };
  return { deposited: amount, owedToCarrier: 0, source };
}

// Needs-review reasons from a passing statement. D3/D7 lines and unknown
// labels flag only the FIRST time a non-zero amount appears on this
// account (`priorLabelsSeen` = normalized labels already seen on earlier
// statements). A personal payment is never flagged any more: every PR /
// PERSONAL PYMNT RCV is owner money in by rule (owner 2026-11-03), so
// 'personal_payment_unmatched' is only kept for weeks stored before it.
export function statementReviewReasons(
  lines: StatementLine[],
  _prTotal: number,
  priorLabelsSeen: Set<string>
): SettlementStatement['reviewReasons'] {
  const reasons: SettlementStatement['reviewReasons'] = [];
  for (const line of lines) {
    if (line.amount === 0) continue;
    const { treatment, unknown } = classifyStatementLine(line);
    const seen = priorLabelsSeen.has(canonicalStatementLabel(line.label));
    if (unknown && !seen) reasons.push({ reason: 'unknown_line', label: line.label });
    else if (treatment.kind === 'expense' && treatment.reviewOnFirst && !seen) reasons.push({ reason: treatment.reviewOnFirst, label: line.label });
  }
  return reasons;
}

// Pages that were not read, from the import job's page map
// (extraction.pageMap, supabase/functions/ai-import/jobEngine.ts).
export function statementPagesOf(extraction: Extraction): StatementPages | null {
  const map = extraction.pageMap;
  if (!Array.isArray(map) || map.length === 0) return null;
  const incomplete = map
    .filter((p) => p.role === 'content' && p.status !== 'read')
    .map((p) => ({ page: p.page, kind: p.kind, ...(p.cause ? { cause: p.cause } : {}), ...(p.detail ? { detail: p.detail } : {}) }));
  const unread = map
    .filter((p) => p.role === 'stored' || (p.role === 'attachment' && p.status !== 'read'))
    .map((p) => ({ page: p.page, kind: p.kind }));
  return { total: extraction.pagesTotal ?? map.length, incomplete, unread };
}

export function buildSettlementStatement(
  extraction: Extraction,
  options: {
    savedFlagged: boolean;
    priorLabelsSeen: Set<string>;
    // Item 6: how far the line details are from the statement (largest
    // line-item or per-group difference), when the gate passed and they
    // differ — saved as a needs-review reason, never blocking.
    lineDetailsDifference?: number | null;
  }
): SettlementStatement {
  const prime = buildPrimeStatementCheck(extraction);
  const prTotal = prReimbursementTotal(extraction);
  const pages = statementPagesOf(extraction);
  const gatePassed = !!prime?.gatePassed;
  const reviewReasons: SettlementStatement['reviewReasons'] = gatePassed ? statementReviewReasons(prime!.lines, prTotal, options.priorLabelsSeen) : [];
  if (prime && !gatePassed && (prime.gateMissing?.length ?? 0) > 0) {
    reviewReasons.push({ reason: 'statement_core_missing', label: prime.gateMissing!.join(', ') });
  }
  if (gatePassed && (prime!.warnings?.length ?? 0) > 0) {
    reviewReasons.push({ reason: 'statement_warning', label: prime!.warnings!.map((w) => w.id).join(', ') });
  }
  if (gatePassed && options.lineDetailsDifference != null && Math.abs(options.lineDetailsDifference) > 0.005) {
    reviewReasons.push({ reason: 'line_details_differ', label: round2(options.lineDetailsDifference).toFixed(2) });
  }
  if (pages && pages.incomplete.length > 0) reviewReasons.push({ reason: 'line_items_incomplete', label: pages.incomplete.map((p) => p.page).join(', ') });
  const loads = splitPrimeLoads(extraction);
  if (loads && loads.matches !== true && (loads.matches === false || gatePassed) && loads.loads.length > 0) {
    reviewReasons.push({
      reason: 'loads_revenue_mismatch',
      // Stage 2: a named failure is shown by name with its orders, never as
      // a partial sum.
      label:
        loads.failures.length > 0
          ? `load_without_revenue_line: ${loads.failures.map((f) => f.order ?? 'no order number').join(', ')}`
          : `${round2(loads.loadRevenue + loads.adjustmentTotal)} vs REVENUE FROM PRIME INC. ${loads.statementRevenue ?? '—'}`,
    });
  }
  // Item 6 (b): with the gate passed, the week's gross is TOTAL REVENUE
  // and the deposit SETTLEMENT TO OPERATOR — never the AI's header fields.
  // Net due stays the printed page-3 figure.
  const printed = printedTotalsOf(extraction);
  if (gatePassed && prime) {
    if (prime.totals.totalRevenue != null) printed.grossRevenue = prime.totals.totalRevenue;
    if (prime.totals.settlementToOperator != null) {
      printed.deposit = prime.totals.settlementToOperator;
      printed.depositSource = 'settlement_to_operator';
    } else if (prime.negativeWeek) {
      // Negative week: the deposit is TOTAL CASH FLOW (< 0), which
      // settlementDeposit() turns into owed to carrier, deposited 0. A
      // statement with no cash-flow section (07/24, owner workbook
      // 2026-11-13: owed 1,155.28, not net due 1,155.35) ends at TOTAL
      // STATEMENT: the cash flow is TOTAL STATEMENT + balance forward.
      const t = prime.totals;
      const cashFlow = t.totalCashFlow ?? (t.totalStatement != null ? round2(t.totalStatement + (t.priorWeekBalanceForward ?? 0)) : null);
      if (cashFlow != null) {
        printed.deposit = cashFlow;
        printed.depositSource = 'settlement_to_operator';
      }
    }
  }
  return {
    version: 1,
    source: prime ? 'prime_statement' : 'printed_totals',
    printed,
    prime: prime ? { ...prime, prReimbursementTotal: round2(prTotal) } : null,
    savedFlagged: options.savedFlagged,
    reviewReasons,
    pages,
    unit: extraction.settlement?.unit?.trim() || null,
    dates: statementDatesOf(extraction),
    escrow: readPrimeEscrow(extraction),
    ytd: prime ? statementYtdRows(extraction) : null,
    funds: primeFundsOf(extraction),
  };
}

// What the statement printed for its dates, as stored in the §77 jsonb.
export function statementDatesOf(extraction: Extraction): StatementDates | null {
  const s = extraction.settlement;
  if (!s) return null;
  const raw = (v: string | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const prime = isPrimeCarrier(s.carrier);
  const statementRaw = statementWeekRawOf(s);
  const confirmed = s.dateConfirmed && s.dateConfirmed.weekEnding === s.weekEnding ? s.dateConfirmed : null;
  const dates: StatementDates = {
    settlementDateRaw: raw(s.settlementDateRaw),
    printDateRaw: raw(s.printDateRaw),
    statementWeekEndingRaw: statementRaw,
    printedWeekEnding: prime ? (statementRaw ? parsePrimeSettlementDate(statementRaw) : parsePrimeSettlementDate(s.settlementDateRaw)) : null,
    pdfCreationDate: pdfCreationDateIso(extraction.pdfCreationDate),
    format: prime && raw(s.settlementDateRaw) ? 'YMD' : (confirmed?.format ?? null),
    confirmedBy: confirmed?.by ?? null,
  };
  return Object.values(dates).some((v) => v != null) ? dates : null;
}

// Settlement or statement pages of this week were not read.
export function lineItemsIncomplete(statement: SettlementStatement | null | undefined): boolean {
  return (statement?.pages?.incomplete?.length ?? 0) > 0;
}

// Normalized labels with a non-zero amount on a stored statement — the
// "already seen" set for first-appearance review flags.
export function labelsSeenOn(statement: SettlementStatement | null | undefined): string[] {
  return (statement?.prime?.lines ?? []).filter((l) => l.amount !== 0).map((l) => canonicalStatementLabel(l.label));
}

// ---------------------------------------------------------------------
// SOURCE LABELS (Part 2) — one verification state per settlement week.
// ---------------------------------------------------------------------
export type SettlementVerification = 'verified_prime' | 'totals_match' | 'unverified';

// The Prime route: a Prime statement page was extracted, its self-check
// passed, and the week was not saved past a failing check.
export function isStatementBacked(statement: SettlementStatement | null | undefined): boolean {
  if (!statement || statement.source !== 'prime_statement' || !statement.prime || statement.savedFlagged) return false;
  // THE GATE (item 6), when the stored statement carries it.
  if (statement.prime.gatePassed != null) return statement.prime.gatePassed;
  if (!statement.prime.passed) return false;
  // Core checks can never be skipped (amendment 1). Statements saved before
  // coreMissing existed are re-derived from their stored totals.
  const coreMissing =
    statement.prime.coreMissing ?? primeCoreMissing(statement.prime.totals, statement.prime.lines, statement.printed?.grossRevenue ?? null);
  return coreMissing.length === 0;
}

// "Totals match": gross, total deductions and net due printed, and
// gross + reimbursements − deductions = net due within $1. Reimbursements
// are the printed total, else the reimbursement lines (0 when none).
export function printedTotalsMatch(printed: PrintedTotals | null | undefined): boolean {
  if (!printed || printed.grossRevenue == null || printed.totalDeductions == null || printed.netDue == null) return false;
  const reimbursements = printed.reimbursements ?? printed.reimbursementLines ?? 0;
  return Math.abs(printed.grossRevenue + reimbursements - printed.totalDeductions - (printed.wages ?? 0) - printed.netDue) <= DOLLAR_TOLERANCE;
}

export function settlementVerification(settlement: { statement?: SettlementStatement | null }): SettlementVerification {
  const st = settlement.statement;
  if (!st || st.savedFlagged) return 'unverified';
  if (isStatementBacked(st)) return 'verified_prime';
  // A Prime page that was extracted but failed its own check never reads
  // as verified in any form.
  if (st.source === 'prime_statement') return 'unverified';
  return printedTotalsMatch(st.printed) ? 'totals_match' : 'unverified';
}

// Guard-chain step (src/data/aiImportCall.ts): a Prime statement page
// that fails its own self-check downgrades confidence to 'low' (the
// existing needs-review machinery); everything else passes unchanged.
export function applyPrimeOperatingStatementCheck(extraction: Extraction): Extraction {
  const check = buildPrimeStatementCheck(extraction);
  if (!check || (check.gatePassed && (check.warnings?.length ?? 0) === 0)) return extraction;
  return { ...extraction, confidence: 'low' };
}
