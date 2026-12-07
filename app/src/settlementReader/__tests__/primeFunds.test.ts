// STAGE 5c-1 (owner 2026-12-06): the lease program's two accrual lines are
// known EXACT labels (same treatment, no unknown_line flag), and Prime's
// fund rows are stored in settlements.statement (jsonb) as read, changing
// no number. docs/decisions/prime-held-funds-proposal.md.
import { readingToExtraction } from '../toExtraction';
import { sanitizeExtraction } from '@/src/import/sanitizeExtraction';
import { buildSettlementStatement } from '@/src/import/settlementStatement';
import { canonicalStatementLabel, classifyStatementLine } from '@/src/import/primeStatementLines';
import { primeFundsOf } from '@/src/import/primeFunds';
import { statementWeekOf } from '@/src/stats/statementRoute';
import { figuresOf, readThrough } from './fixtures/runReader';
import { leaseReading, leaseWeek, reading0116 } from './fixtures/primeLeaseWeeks';
import type { ContentReading } from '../schema';
import type { Extraction } from '@/src/import/types';

const meta = { pagesTotal: 6, contentPages: [1, 2, 3, 4, 5, 6], attachmentPages: [] };
const statementOf = (e: Extraction) => buildSettlementStatement(sanitizeExtraction(e), { savedFlagged: false, priorLabelsSeen: new Set() });

describe('a) the two accruals: known exact labels, same treatment', () => {
  test('exact labels: Misc expense, not unknown', () => {
    for (const label of ['ACCRUAL & REIMB FOR TIRE EXP', 'ACCRUAL EXCESS MILEAGE']) {
      expect(classifyStatementLine({ section: 'other', label })).toEqual({ treatment: { kind: 'expense', category: 'Misc' }, unknown: false });
    }
  });
  test('a near spelling or a cut-short label is NOT matched (exact only): still unknown, Misc', () => {
    for (const label of ['ACCRUAL & REIMB FOR TIRE EXPENSE', 'ACCRUAL EXCESS MILEAG', 'ACCRUAL EXCESS MILEAGE COST', 'ACCRUAL & REIMB FOR TIRE']) {
      expect(classifyStatementLine({ section: 'other', label })).toEqual({ treatment: { kind: 'expense', category: 'Misc' }, unknown: true });
      expect(canonicalStatementLabel(label)).not.toMatch(/^ACCRUAL (REIMB FOR TIRE EXP|EXCESS MILEAGE)$/);
    }
  });
  test('10/23: profit 967.62, deposit 937.40; tire 90.37 counted, excess mileage −16.35 offset; no unknown_line', () => {
    const t = readThrough(leaseReading(leaseWeek('2026-10-23')), { pages: 8, lastContentPage: 6, cashFlowPrinted: true, importDate: '2026-10-24' });
    expect(figuresOf(t.extraction!, '2026-10-24')).toMatchObject({ status: 'pass', profit: 967.62, deposited: 937.4 });
    const statement = statementOf(t.extraction!);
    const ledger = statementWeekOf({ id: 'p', statement })!.ledger;
    expect(ledger.find((l) => l.label === 'ACCRUAL & REIMB FOR TIRE EXP')).toMatchObject({ status: 'counted', contribution: 90.37, category: 'Misc' });
    expect(ledger.find((l) => l.label === 'ACCRUAL EXCESS MILEAGE')).toMatchObject({ status: 'offset', contribution: -16.35, category: 'Misc' });
    expect(statement.reviewReasons.filter((r) => r.reason === 'unknown_line')).toEqual([]);
  });
});

describe('b) fund rows stored as read (informational)', () => {
  test('01/16 balance sheet: PERF BD/EMGCY FD (YTD 35.00), CASH FUND FOR TIRES 1,002.67, TOTAL ASSETS NP 1,037.67', () => {
    expect(statementOf(readingToExtraction(reading0116(), meta)).funds).toEqual({
      balanceSheet: [
        { label: 'PERF BD/EMGCY FD', weeks: null, ytd: 35, ltd: null },
        { label: 'CASH FUND FOR TIRES', weeks: 1002.67, ytd: null, ltd: null },
        { label: 'TOTAL ASSETS NP', weeks: 1037.67, ytd: null, ltd: null },
      ],
      accounts: [],
    });
  });

  test('every accounts-page row the reader returns is kept as read, in its shape', () => {
    const r: ContentReading = {
      ...reading0116(),
      accounts: [
        { page: 3, account: 'PERFORMANCE BOND/EMER FUND PAID', priorBalance: '.00', thisWeek: '35.00', balance: '35.00', ratePct: '' },
        { page: 3, account: 'CURRENT TIRE', priorBalance: '', thisWeek: '', balance: '1,002.67', ratePct: '' },
      ],
    };
    const st = statementOf(readingToExtraction(r, meta));
    expect(st.funds?.accounts).toEqual([
      { account: 'PERFORMANCE BOND/EMER FUND PAID', priorBalance: 0, thisWeek: 35, balance: 35 },
      { account: 'CURRENT TIRE', priorBalance: null, thisWeek: null, balance: 1002.67 },
    ]);
    // The escrow fields read from the same rows are unchanged.
    expect(st.escrow).toEqual(statementOf(readingToExtraction({ ...r, accounts: [r.accounts[0]] }, meta)).escrow);
  });

  test('a reading made before this change (no accountRows): the balance-sheet rows are still stored, accounts empty', () => {
    const e = readingToExtraction({ ...reading0116(), accounts: [{ page: 3, account: 'PERFORMANCE BOND/EMER FUND PAID', priorBalance: '', thisWeek: '35.00', balance: '35.00', ratePct: '' }] }, meta);
    const old: Extraction = { ...e, settlement: { ...e.settlement!, operating: { ...e.settlement!.operating, accountRows: undefined } } };
    expect(primeFundsOf(old)).toMatchObject({ accounts: [], balanceSheet: [{ label: 'PERF BD/EMGCY FD' }, { label: 'CASH FUND FOR TIRES' }, { label: 'TOTAL ASSETS NP' }] });
  });

  test('another carrier: nothing stored', () => {
    expect(primeFundsOf(readingToExtraction({ ...reading0116(), carrier: 'OTHER CARRIER LLC' }, meta))).toBeNull();
  });

  test('the fund rows change no number: same statement with and without them', () => {
    const e = readingToExtraction(reading0116(), meta);
    const op = e.settlement!.operating!;
    const without: Extraction = { ...e, settlement: { ...e.settlement!, operating: { ...op, recapLines: [], accountRows: undefined } } };
    const a = statementOf(e);
    const b = statementOf(without);
    expect(b.funds?.balanceSheet.map((r) => r.label)).toEqual(['TOTAL ASSETS NP']);
    expect(statementWeekOf({ id: 'p', statement: a })!.ledger).toEqual(statementWeekOf({ id: 'p', statement: b })!.ledger);
    expect(a.printed).toEqual(b.printed);
  });
});
