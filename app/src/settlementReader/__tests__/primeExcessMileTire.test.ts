// STAGE 5a (owner 2026-12-06): Prime lease weeks print EXCESS MILE/TIRE
// AMOUNT between GROSS AMOUNT DUE UNIT and NET AMOUNT DUE UNIT (and again in
// the recap as NET XS MI/TIRE/MI INC). Two imports failed as rule_gap
// (02/13: difference 55.96, 01/30: 74.58) because the net-due identity did
// not add it. Fixture: fixtures/primeLeaseWeeks.ts (what is real is listed
// there).
import { readingToExtraction } from '../toExtraction';
import { chargedReads } from '../machine';
import { checkSettlementReconciliation } from '@/src/import/settlementReconciliation';
import { primeExcessMileTireOf } from '@/src/import/primeExcessMileTire';
import { evaluateSettlementGate } from '@/src/import/settlementGate';
import { PRIME_WEEK_ENDINGS, primeWeekExtraction } from '@/src/import/__tests__/fixtures/primeWeeks2026';
import { golden0814 } from '@/src/data/__tests__/golden0814Fixture';
import { PRIME_18_WEEKS } from './fixtures/prime18Weeks';
import { printedFromWeek } from './fixtures/printedReading';
import { figuresOf, readThrough } from './fixtures/runReader';
import { LEASE_WEEKS, leaseReading, leaseWeek, type LeaseOptions } from './fixtures/primeLeaseWeeks';
import type { ContentReading } from '../schema';
import { sanitizeExtraction } from '@/src/import/sanitizeExtraction';
import { buildSettlementStatement } from '@/src/import/settlementStatement';
import { statementWeekOf } from '@/src/stats/statementRoute';

const r2 = (n: number) => Math.round(n * 100) / 100;
const meta = { pagesTotal: 6, contentPages: [1, 2, 3, 4, 5, 6], attachmentPages: [] };
const extractionOf = (reading: ContentReading) => readingToExtraction(reading, meta);
// Issue amounts to the cent (the check itself compares within $1).
const issuesOf = (iso: string, opts: LeaseOptions = {}) =>
  checkSettlementReconciliation(extractionOf(leaseReading(leaseWeek(iso), opts))).issues.map((i) =>
    Object.fromEntries(Object.entries(i).map(([k, v]) => [k, typeof v === 'number' ? r2(v) : v]))
  );
const run1023 = (opts: LeaseOptions = {}) => readThrough(leaseReading(leaseWeek('2026-10-23'), opts), { pages: 8, lastContentPage: 6, cashFlowPrinted: true, importDate: '2026-10-24' });

describe('the five lease weeks: the settlement-side identity with EXCESS MILE/TIRE AMOUNT', () => {
  test.each(LEASE_WEEKS.map((w) => w.weekEnding))('%s: TOTAL REV + REIMBURSED − DEDUCTIONS − WAGES = GROSS AMOUNT DUE; + XS = NET DUE; + interest = deposit', (iso) => {
    const w = leaseWeek(iso);
    expect(r2(w.revenue + w.reimbursed - w.deductions - w.wages)).toBe(w.grossDue);
    expect(r2(w.grossDue + w.excessMileTire)).toBe(w.netDue);
    expect(r2(w.netDue + w.interest)).toBe(w.deposit);
    const xs = primeExcessMileTireOf(extractionOf(leaseReading(w)).settlement);
    expect(xs).toEqual({ amount: w.excessMileTire, accounts: w.excessMileTire, recap: w.excessMileTire, conflict: false });
    // Every settlement-side check passes: net due AND the deposit chain.
    expect(issuesOf(iso)).toEqual([]);
  });

  test('without the term (before stage 5a) the two device failures reappear: 02/13 1,503.27 vs 1,559.23, 01/30 1,064.95 vs 1,139.53', () => {
    expect(issuesOf('2026-02-13', { accounts: null, recap: null })).toEqual([{ type: 'netDueMismatch', stated: 1503.27, computed: 1559.23 }]);
    expect(issuesOf('2026-01-30', { accounts: null, recap: null })).toEqual([{ type: 'netDueMismatch', stated: 1064.95, computed: 1139.53 }]);
  });

  test('only one printed place read: that one is used (accounts page, else recap)', () => {
    expect(issuesOf('2026-06-26', { recap: null })).toEqual([]);
    expect(issuesOf('2026-06-26', { accounts: null })).toEqual([]);
  });

  test('printed .00 counts as 0 (a week with no excess mile/tire amount behaves as before)', () => {
    const w = { ...leaseWeek('2026-07-17'), excessMileTire: 0, netDue: 65.3, deposit: 67.83 };
    const xs = primeExcessMileTireOf(extractionOf(leaseReading(w, { accounts: '.00', recap: '.00' })).settlement);
    expect(xs).toEqual({ amount: 0, accounts: 0, recap: 0, conflict: false });
    expect(checkSettlementReconciliation(extractionOf(leaseReading(w, { accounts: '.00', recap: '.00' }))).issues).toEqual([]);
  });
});

describe('never guessed', () => {
  test('the two printed places disagree: named failure excessMileTireMismatch (accounts vs recap), net due not checked on either', () => {
    const issues = issuesOf('2026-10-23', { recap: '47.02-' });
    expect(issues).toEqual([{ type: 'excessMileTireMismatch', stated: -74.02, computed: -47.02 }]);
    const g = evaluateSettlementGate(extractionOf(leaseReading(leaseWeek('2026-10-23'), { recap: '47.02-' })), { importDate: '2026-10-24' });
    expect(g).toMatchObject({ status: 'fail', reason: 'net_due_differs', failures: ['excessMileTireMismatch'], details: [{ check: 'excessMileTireMismatch', printed: -74.02, read: -47.02 }] });
  });

  test('a sign that differs between the two places is a disagreement too (no sign is guessed)', () => {
    expect(issuesOf('2026-10-23', { recap: '74.02' })).toEqual([{ type: 'excessMileTireMismatch', stated: -74.02, computed: 74.02 }]);
  });

  test('the term read without its minus in both places: the net due fails (148.04 off), never passes', () => {
    expect(issuesOf('2026-10-23', { accounts: '74.02', recap: '74.02' })).toEqual([{ type: 'netDueMismatch', stated: 932.62, computed: 1080.66 }]);
  });

  test('a label our rule does not know: the term is missing, the difference equals the printed figure: rule_gap as before (no second read, not counted)', () => {
    const t = run1023({ accountsLabel: 'XS MILE/TIRE AMT', recap: null });
    expect(t.progress.state).toBe('failed');
    expect(chargedReads(t.progress)).toBe(0);
    expect(t.progress.failure).toMatchObject({ reason: 'rule_gap', check: 'netDueMismatch', printed: 932.62, read: 1006.64, ruleGap: { difference: 74.02, label: 'XS MILE/TIRE AMT', amount: 74.02 } });
  });

  test('a wrong term whose remaining difference is another printed figure: still rule_gap', () => {
    // The tire accrual 90.37 read as the term: 1,006.64 − 90.37 = 916.27;
    // 932.62 − 916.27 = 16.35 = the printed ACCRUAL EXCESS MILEAGE.
    const t = run1023({ accounts: '90.37-', recap: '90.37-' });
    expect(t.progress.failure).toMatchObject({ reason: 'rule_gap', check: 'netDueMismatch', printed: 932.62, read: 916.27, ruleGap: { difference: 16.35, label: 'ACCRUAL EXCESS MILEAGE' } });
  });

  test('a wrong term that no printed figure explains: an ordinary net-due failure (reads again), never a pass', () => {
    const t = run1023({ accounts: '47.02-', recap: '47.02-' });
    expect(t.progress.failure).toBeNull();
    expect(t.progress.lastReadCause).toBe('auto');
    expect(t.progress.reads[0]).toMatchObject({ outcome: 'failed', reason: 'net_due_differs' });
  });

  test('carrier isolation: the same rows on another carrier add nothing (the net due fails as before)', () => {
    expect(primeExcessMileTireOf(extractionOf(leaseReading(leaseWeek('2026-10-23'), { carrier: 'OTHER CARRIER LLC' })).settlement)).toBeNull();
    expect(issuesOf('2026-10-23', { carrier: 'OTHER CARRIER LLC' })).toContainEqual({ type: 'netDueMismatch', stated: 932.62, computed: 1006.64 });
  });
});

describe('26/10/23 through the reader: what the app shows today (report only)', () => {
  test('passes; deposit 937.40; profit 967.62 with the tire accrual 90.37 counted and the excess mileage 16.35 credited', () => {
    const t = run1023();
    expect(t.progress.state).toBe('ready');
    const f = figuresOf(t.extraction!, '2026-10-24');
    expect(f).toMatchObject({ status: 'pass', revenue: 4766.27, netDue: 932.62, deposited: 937.4, owedToCarrier: 0, profit: 967.62 });
    // Bridge: profit − bond 35.00 + interest 4.78 = deposit.
    expect(r2(f.profit - 35 + 4.78)).toBe(937.4);
    // How each lease line is treated today: both accruals are unknown labels,
    // counted as Misc (flagged unknown_line the first time).
    const statement = buildSettlementStatement(sanitizeExtraction(t.extraction!), { savedFlagged: false, priorLabelsSeen: new Set() });
    const ledger = statementWeekOf({ id: 'preview', statement })!.ledger;
    const entry = (label: string) => ledger.find((l) => l.label === label);
    expect(entry('ACCRUAL & REIMB FOR TIRE EXP')).toMatchObject({ status: 'counted', contribution: 90.37, category: 'Misc' });
    expect(entry('ACCRUAL EXCESS MILEAGE')).toMatchObject({ status: 'offset', contribution: -16.35, category: 'Misc' });
    expect(entry('ACCRUAL PERFORMANCE BOND')).toMatchObject({ status: 'excluded', reason: 'escrow' });
    expect(entry('INTEREST INCOME FROM DEPOSIT')).toMatchObject({ status: 'excluded', reason: 'interest_income' });
    expect(statement.reviewReasons).toEqual(expect.arrayContaining([
      { reason: 'unknown_line', label: 'ACCRUAL & REIMB FOR TIRE EXP' },
      { reason: 'unknown_line', label: 'ACCRUAL EXCESS MILEAGE' },
    ]));
  });
});

describe('no existing week changes', () => {
  test.each(PRIME_WEEK_ENDINGS)('%s (owner, 17 weeks): no excess mile/tire row, the term adds 0', (iso) => {
    expect(primeExcessMileTireOf(primeWeekExtraction(iso).settlement)).toEqual({ amount: 0, accounts: null, recap: null, conflict: false });
  });
  test('golden 08-14 and the 18 reader weeks: the term adds 0', () => {
    expect(primeExcessMileTireOf(golden0814().settlement)?.amount).toBe(0);
    for (const w of PRIME_18_WEEKS) {
      const xs = primeExcessMileTireOf(extractionOf(printedFromWeek(w)).settlement);
      expect(xs).toEqual({ amount: 0, accounts: null, recap: null, conflict: false });
    }
  });
});
