// STAGE 5b R1 + R2 (owner 2026-12-06): a Prime lease operator's first week,
// 26/01/16: no revenue (TOTAL REV "NO ENTRY FOR THIS RUN", recap .00, the
// statement's revenue labels printed blank), a negative week with no CASH
// FLOW section. docs/decisions/prime-lease-program-weeks-proposal.md.
import { readingToExtraction } from '../toExtraction';
import { evaluateSettlementGate } from '@/src/import/settlementGate';
import { sanitizeExtraction } from '@/src/import/sanitizeExtraction';
import { buildSettlementStatement } from '@/src/import/settlementStatement';
import { statementWeekOf } from '@/src/stats/statementRoute';
import { figuresOf, readThrough } from './fixtures/runReader';
import { reading0116, type Options0116 } from './fixtures/primeLeaseWeeks';
import type { Extraction } from '@/src/import/types';
import { primeZeroRevenueSettlement } from '@/src/import/primeZeroRevenue';
import { PRIME_WEEK_ENDINGS, primeWeekExtraction } from '@/src/import/__tests__/fixtures/primeWeeks2026';
import { golden0814 } from '@/src/data/__tests__/golden0814Fixture';
import { PRIME_18_WEEKS } from './fixtures/prime18Weeks';
import { printedFromWeek } from './fixtures/printedReading';
import { LEASE_WEEKS, leaseReading } from './fixtures/primeLeaseWeeks';

const r2 = (n: number) => Math.round(n * 100) / 100;
const IMPORT_DATE = '2026-01-17';
const meta = { pagesTotal: 6, contentPages: [1, 2, 3, 4, 5, 6], attachmentPages: [] };
const extraction = (o: Options0116 = {}) => readingToExtraction(reading0116(o), meta);
const gate = (e: Extraction) => evaluateSettlementGate(sanitizeExtraction(e), { importDate: IMPORT_DATE })!;
const run = (o: Options0116 = {}) => readThrough(reading0116(o), { pages: 6, lastContentPage: 6, cashFlowPrinted: false, importDate: IMPORT_DATE });

describe('26/01/16 passes', () => {
  test.each([
    ['as read (no TOTAL REVENUE row)', {}],
    ['the model also copied the blank TOTAL REVENUE row', { blankTotalRevenueRow: true }],
    ['the recap revenue row labeled TOTAL REVENUE', { recapRevenueLabel: 'TOTAL REVENUE' }],
  ] as [string, Options0116][])('%s: Certify card, revenue 0, owed to carrier 408.11, deposit 0', (_, o) => {
    const t = run(o);
    expect(t.progress.state).toBe('ready');
    const f = figuresOf(t.extraction!, IMPORT_DATE);
    expect(f).toMatchObject({ status: 'pass', revenue: 0, netDue: -408.11, deposited: 0, owedToCarrier: 408.11, profit: -1477.88, expenses: 1477.88 });
  });

  test('profit −1,477.88; ADVANCES and the bond excluded; bridge −1,477.88 + 1,104.77 − 35.00 = −408.11 (difference 0)', () => {
    const statement = buildSettlementStatement(sanitizeExtraction(extraction()), { savedFlagged: false, priorLabelsSeen: new Set() });
    const week = statementWeekOf({ id: 'preview', statement })!;
    expect(week.gross).toBe(0);
    expect(r2(week.expenses)).toBe(1477.88);
    expect(week.addBacks).toEqual([
      { label: 'ADVANCES', reason: 'advance', amount: -1104.77 },
      { label: 'ACCRUAL PERFORMANCE BOND', reason: 'escrow', amount: 35 },
    ]);
    const bridge = r2(week.gross - week.expenses - week.addBacks.reduce((a, b) => a + b.amount, 0) + week.interestIncome + week.balanceForward);
    expect(bridge).toBe(-408.11);
    expect(week.deposit).toBe(-408.11);
    expect(statement.prime?.checks.find((c) => c.id === 'owedToCarrier')).toMatchObject({ expected: -408.11, actual: -408.11, passed: true });
  });
});

describe('what must still fail (named)', () => {
  test.each([
    ['a revenue value on the statement', { statement: { 'REVENUE FROM PRIME INC.': '12.00' } }],
    ['a revenue value in the recap', { summary: { 'TOTAL REVENUE FROM SETTLEMENTS': '12.00' } }],
    ['a revenue line on the settlement', { extraRevenueLine: '12.00' }],
    ['the recap revenue row not read (only one printed place)', { summary: { 'TOTAL REVENUE FROM SETTLEMENTS': null } }],
  ] as [string, Options0116][])('%s: statement_not_read (TOTAL REVENUE)', (_, o) => {
    expect(gate(extraction(o))).toMatchObject({ status: 'fail', reason: 'statement_not_read', failures: expect.arrayContaining(['totalRevenue']) });
  });

  test('TOTAL STATEMENT ≠ TOTAL OPERATING EXPENSES: no zero revenue, and the owed check fails first (statement_check_failed)', () => {
    const e = extraction({ statement: { 'TOTAL STATEMENT OF INCOME & EXPENSE': '400.11-' } });
    expect(gate(e)).toMatchObject({ status: 'fail', reason: 'statement_check_failed', failures: ['owedToCarrier'] });
    expect(buildSettlementStatement(sanitizeExtraction(e), { savedFlagged: false, priorLabelsSeen: new Set() }).prime?.gateMissing).toContain('totalRevenue');
  });

  test('the settlement identity off (0 + 2,579.72 − 2,887.83 ≠ −408.11): net_due_differs', () => {
    expect(gate(extraction({ summary: { 'TOTAL DEDUCTIONS FROM TRUCK': '2,887.83' } }))).toMatchObject({ status: 'fail', reason: 'net_due_differs', failures: ['netDueMismatch'] });
  });

  test('R2: TOTAL STATEMENT ≠ the printed net due: statement_check_failed (owedToCarrier)', () => {
    const g = gate(extraction({ summary: { 'NET AMOUNT DUE UNIT': '400.11-', 'GROSS AMOUNT DUE UNIT': '400.11-' } }));
    expect(g).toMatchObject({ status: 'fail', reason: 'statement_check_failed', failures: ['owedToCarrier'], details: [{ check: 'owedToCarrier', printed: -408.11, read: -400.11 }] });
  });

  test('a missing total: TOTAL OPERATING EXPENSES not read', () => {
    expect(gate(extraction({ statement: { 'TOTAL OPERATING EXPENSES': null } }))).toMatchObject({ status: 'fail', reason: 'statement_not_read', failures: expect.arrayContaining(['totalOperatingExpenses']) });
  });

  test('R2: net due not read: statement_not_read (NET AMOUNT DUE UNIT)', () => {
    expect(gate(extraction({ summary: { 'NET AMOUNT DUE UNIT': null } }))).toMatchObject({ status: 'fail', reason: 'statement_not_read', failures: expect.arrayContaining(['netDue']) });
  });

  test('statement week ending ≠ settlement date: date_mismatch', () => {
    expect(gate(extraction({ statementWeekEndingRaw: '26/01/09' }))).toMatchObject({ status: 'fail', reason: 'date_mismatch' });
  });

  test('a statement page not read: page_not_read', () => {
    const e = extraction();
    const pageMap = (e.pageMap ?? []).map((p) => (p.page === 6 ? { ...p, kind: 'statement', status: 'failed' as const } : p));
    expect(gate({ ...e, pageMap })).toMatchObject({ status: 'fail', reason: 'page_not_read' });
  });

  test('another carrier with the same layout: no zero-revenue rule', () => {
    const r = { ...reading0116(), carrier: 'OTHER CARRIER LLC' };
    expect(gate(readingToExtraction(r, meta)).status).toBe('fail');
  });
});

describe('no existing week changes', () => {
  // R1 never fires. R2's check runs only on a negative week with no cash-flow
  // section: of all these weeks that is the owner's workbook week 07/24
  // (TOTAL STATEMENT 1,155.28-), where it passes to the cent.
  const noRuleFired = (e: Extraction) => {
    const st = buildSettlementStatement(sanitizeExtraction(e), { savedFlagged: false, priorLabelsSeen: new Set() });
    expect(primeZeroRevenueSettlement(e.settlement)).toBe(false);
    const owed = st.prime?.checks.find((c) => c.id === 'owedToCarrier');
    if (e.settlement?.weekEnding === '2026-07-24' || e.settlement?.settlementDateRaw === '26/07/24') expect(owed).toMatchObject({ expected: -1155.28, actual: -1155.28, passed: true });
    else expect(owed).toBeUndefined();
  };
  test.each(PRIME_WEEK_ENDINGS)('%s (owner, 17 weeks): neither rule fires', (iso) => noRuleFired(primeWeekExtraction(iso)));
  test('golden 08-14, the 18 reader weeks and the five lease weeks: neither rule fires', () => {
    noRuleFired(golden0814());
    for (const w of PRIME_18_WEEKS) noRuleFired(readingToExtraction(printedFromWeek(w), meta));
    for (const w of LEASE_WEEKS) noRuleFired(readingToExtraction(leaseReading(w), meta));
  });
});
