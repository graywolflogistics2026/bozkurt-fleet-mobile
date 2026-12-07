// NO WASTED RE-READS (stage 5b D-RR + D5, owner 2026-12-06). 26/01/16 used
// the 4 hard-cap reads (about $0.51), all statement_not_read. A failure that
// is a layout fact the first read saw clearly gets no automatic read and no
// [Read again]; every other failure keeps re-reading exactly as before.
// docs/decisions/prime-lease-program-weeks-proposal.md section 3.
import { canReadAgain, deterministicLayout, readAgain, type ReaderFailure } from '../machine';
import type { ContentRange } from '../range';
import type { ContentReading } from '../schema';
import { readerFailureLines, readerJobView } from '@/src/import/readerJob';
import { readThrough } from './fixtures/runReader';
import { reading0116, type Options0116 } from './fixtures/primeLeaseWeeks';
import en from '@/src/i18n/locales/en.json';

const lookup = (key: string, opts: Record<string, unknown> = {}) => {
  const v = key.split('.').reduce<any>((o, k) => o?.[k], en) as string | undefined;
  return (v ?? String(opts.defaultValue ?? key)).replace(/\{\{(\w+)\}\}/g, (_, k) => String(opts[k]));
};
const run = (o: Options0116, edit: (r: ContentReading) => ContentReading = (r) => r) =>
  readThrough(edit(reading0116(o)), { pages: 6, lastContentPage: 6, cashFlowPrinted: false, importDate: '2026-01-17' });
// R1 cannot apply: the recap revenue row was not read (one printed place).
const noRecap: Options0116 = { summary: { 'TOTAL REVENUE FROM SETTLEMENTS': null } };
const totalRevenueRow = (weeks: string) => (r: ContentReading): ContentReading => ({
  ...r,
  statement: { ...r.statement, rows: [...r.statement.rows.slice(0, 3), { page: 5, label: 'TOTAL REVENUE', weeks, ytd: '', ltd: '' }, ...r.statement.rows.slice(3)] },
});

describe('deterministic: no second read, no [Read again], a plain reason', () => {
  test('TOTAL REVENUE copied as .00 (and R1 cannot apply): failed after ONE read', () => {
    const t = run(noRecap, totalRevenueRow('.00'));
    expect(t.progress).toMatchObject({ state: 'failed', step: 'done', readsStarted: 1 });
    expect(t.progress.failure).toMatchObject({ reason: 'statement_not_read', failures: ['totalRevenue'], deterministic: { kind: 'blank_total', label: 'TOTAL REVENUE' } });
    expect(canReadAgain(t.progress)).toBe(false);
    expect(readAgain(t.progress)).toBeNull();
    const view = readerJobView({ id: 'j', status: 'failed', updatedAt: '2026-12-06T12:00:00Z', reader: t.progress } as never, '2026-12-06T12:00:00Z');
    if (view.state !== 'failed') throw new Error('expected failed');
    expect(view.readAgain).toBeNull();
    const lines = readerFailureLines(view, lookup);
    expect(lines[0]).toBe('Your statement prints TOTAL REVENUE with no amount. The app cannot read this layout yet. Nothing was saved; no more reads were spent.');
    expect(lines).toContain('Not read: TOTAL REVENUE (looked for on pages 5–6).');
  });

  test('no statement page, no TOTAL STATEMENT in the range or the read: total_not_printed', () => {
    const r = reading0116();
    const read: ContentReading = { ...r, statement: { ...r.statement, rows: r.statement.rows.filter((x) => !/^TOTAL STATEMENT/.test(x.label)) } };
    const range = { lastContentPage: 4, statementFirst: null, cashFlowPrinted: false, noStatementFound: true } as ContentRange;
    const failure: ReaderFailure = { reason: 'statement_not_read', failures: ['totalStatement'] };
    expect(deterministicLayout(read, failure, range)).toEqual({ kind: 'total_not_printed', label: 'TOTAL STATEMENT OF INCOME & EXPENSE' });
    expect(lookup('importFlow.reader.reason.layoutTotalNotPrinted', { label: 'TOTAL STATEMENT OF INCOME & EXPENSE' })).toBe(
      'Your statement does not print TOTAL STATEMENT OF INCOME & EXPENSE. The app cannot read this layout yet. Nothing was saved; no more reads were spent.'
    );
    // A range stored before this change (no flag): not proven, re-reads.
    expect(deterministicLayout(read, failure, { ...range, noStatementFound: undefined })).toBeNull();
    expect(deterministicLayout(read, failure, { ...range, noStatementFound: false })).toBeNull();
  });
});

describe('everything else still re-reads', () => {
  const rereads = (t: ReturnType<typeof run>) => {
    expect(t.progress).toMatchObject({ state: 'reading', step: 'content', lastReadCause: 'auto', readsStarted: 1 });
  };
  test('TOTAL REVENUE copied with a BLANK cell: a value can be dropped by the model, re-read', () => rereads(run(noRecap, totalRevenueRow(''))));
  test('TOTAL REVENUE row not copied at all: re-read', () => rereads(run(noRecap)));
  test('one missing total printed .00, another not copied: re-read', () => rereads(run({ ...noRecap, statement: { 'TOTAL OPERATING EXPENSES': null } }, totalRevenueRow('.00'))));
  test('a net-due mismatch no printed figure explains: re-read', () => rereads(run({ summary: { 'TOTAL DEDUCTIONS FROM TRUCK': '2,887.83' } })));
  test('other failure reasons are never deterministic', () => {
    const read = totalRevenueRow('.00')(reading0116());
    for (const reason of ['page_not_read', 'statement_check_failed', 'net_due_differs', 'date_mismatch', 'gross_differs'] as const) {
      expect(deterministicLayout(read, { reason, failures: ['totalRevenue'] }, null)).toBeNull();
    }
    expect(deterministicLayout(read, { reason: 'statement_not_read', failures: ['statementWeek'] }, null)).toBeNull();
    expect(deterministicLayout(read, { reason: 'statement_not_read', failures: ['netDue'] }, null)).toBeNull();
  });
});
