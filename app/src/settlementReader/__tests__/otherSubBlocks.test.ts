// OTHER INCOME AND EXPENSE SUB-BLOCKS (owner 2026-12-06, lease week
// 26/10/23): Prime prints two sub-blocks inside the block, each with a
// sub-heading (no amount) and its own subtotal. ACCRUAL EXCESS MILEAGE sits
// under "TOTAL START UP & EXCESS MILEAG"; the reader used to take that
// subtotal as the row's block total, found no block, and dropped the row.
// The week saved without line rows (section_other 16.35, statement_warning),
// and the 16.35 reached profit only as a "lines not read" gap row.
import { readThrough } from './fixtures/runReader';
import { leaseReadingWithStatement, leaseWeek, withRealOtherBlock } from './fixtures/primeLeaseWeeks';
import { placeStatementRows } from '../toExtraction';
import { evaluateSettlementGate } from '@/src/import/settlementGate';
import { sanitizeExtraction } from '@/src/import/sanitizeExtraction';
import { buildSettlementStatement, settlementDeposit } from '@/src/import/settlementStatement';
import { statementWeekOf } from '@/src/stats/statementRoute';
import type { ContentReading } from '../schema';

const r2 = (n: number) => Math.round(n * 100) / 100;
const IMPORT = '2026-10-24';
function run(reading: ContentReading) {
  const t = readThrough(reading, { pages: 8, lastContentPage: 6, cashFlowPrinted: true, importDate: IMPORT });
  expect(t.progress.state).toBe('ready');
  const extraction = sanitizeExtraction(t.extraction!);
  const gate = evaluateSettlementGate(extraction, { importDate: IMPORT })!;
  const statement = buildSettlementStatement(extraction, { savedFlagged: false, priorLabelsSeen: new Set() });
  const week = statementWeekOf({ id: 'w', statement })!;
  const other = (extraction.settlement!.operating!.lines ?? []).filter((l) => l.section === 'other').map((l) => [l.label, l.amount]);
  return { extraction, gate, statement, week, other };
}
const real = (opts?: { excessMileageRead?: string }) => withRealOtherBlock(leaseReadingWithStatement(leaseWeek('2026-10-23')), opts);

describe('26/10/23 OTHER INCOME AND EXPENSE as printed (two sub-blocks)', () => {
  test('ACCRUAL EXCESS MILEAGE is stored in the block; sub-headings and subtotals are not lines', () => {
    const { extraction, other } = run(real());
    expect(other).toEqual([
      ['ACCRUAL PERFORMANCE BOND', -35],
      ['INTEREST INCOME FROM DEPOST', 4.78],
      ['ACCRUAL EXCESS MILEAGE', 16.35],
    ]);
    const labels = (extraction.settlement!.operating!.lines ?? []).map((l) => l.label);
    for (const l of ['INTEREST INCOME AND EXPENSE', 'START UP & EXCESS MILEAGE COST', 'TOTAL INTEREST INCOME AND EXPE', 'TOTAL START UP & EXCESS MILEAG']) expect(labels).not.toContain(l);
    expect(r2(other.reduce((s, [, a]) => s + (a as number), 0))).toBe(-13.87);
  });

  test('section_other passes, line details match, no statement_warning; the row is the known offset 16.35', () => {
    const { gate, statement, week } = run(real());
    expect(gate).toMatchObject({ status: 'pass', lineDetails: 'match', lineDifference: null });
    expect(statement.prime!.checks.find((c) => c.id === 'section_other')?.passed).toBe(true);
    expect(statement.reviewReasons.map((r) => r.reason)).not.toContain('statement_warning');
    expect(week.ledger.find((e) => e.label === 'ACCRUAL EXCESS MILEAGE')).toMatchObject({ status: 'offset', contribution: -16.35, category: 'Misc' });
    expect(week.ledger.some((e) => e.reason === 'line_residual')).toBe(false);
  });

  test('profit 967.62, expenses 3,798.65 and deposit 937.40, as before the fix', () => {
    const { week, statement } = run(real());
    expect([r2(week.gross), r2(week.expenses), r2(week.gross - week.expenses)]).toEqual([4766.27, 3798.65, 967.62]);
    expect(settlementDeposit({ statement }).deposited).toBe(937.4);
  });

  test('the row read differently from its printed subtotal: still warns (26.35 vs 16.35; the check allows $1)', () => {
    const { gate, statement, week } = run(real({ excessMileageRead: '26.35' }));
    expect(gate).toMatchObject({ status: 'pass', lineDetails: 'mismatch', lineCauses: [{ kind: 'statement_line_sum', check: 'section_other', difference: -10 }] });
    expect(statement.reviewReasons.map((r) => r.reason)).toContain('statement_warning');
    // Profit still the printed totals.
    expect(r2(week.gross - week.expenses)).toBe(967.62);
  });

  test('control: the same week without sub-blocks behaves as before', () => {
    const { gate, other, week } = run(leaseReadingWithStatement(leaseWeek('2026-10-23')));
    expect(gate).toMatchObject({ status: 'pass', lineDetails: 'match' });
    expect(other).toEqual([
      ['ACCRUAL PERFORMANCE BOND', -35],
      ['ACCRUAL EXCESS MILEAGE', 16.35],
      ['INTEREST INCOME FROM DEPOSIT', 4.78],
    ]);
    expect(r2(week.gross - week.expenses)).toBe(967.62);
  });

  test('only the named subtotals are skipped: an unknown line before a misspelled block total stays out of the next block', () => {
    const rows = [
      { page: 5, label: 'SOME NEW TIRE LINE', weeks: '10.00-', ytd: '', ltd: '' },
      { page: 5, label: 'TOTAL TIRESS', weeks: '10.00-', ytd: '', ltd: '' },
      { page: 5, label: 'COMPANY STORE', weeks: '5.00-', ytd: '', ltd: '' },
      { page: 5, label: 'TOTAL MISCELLANEOUS', weeks: '5.00-', ytd: '', ltd: '' },
    ];
    expect(placeStatementRows(rows).map((p) => [p.label, p.section])).toEqual([
      ['SOME NEW TIRE LINE', null],
      ['TOTAL TIRESS', null],
      ['COMPANY STORE', 'misc'],
      ['TOTAL MISCELLANEOUS', 'misc'],
    ]);
  });
});
