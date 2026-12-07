import type { Extraction } from './types';
import { isPrimeCarrier } from './primeOperatingStatement';
import { normalizeStatementLabel } from './primeStatementLines';
import { totalFieldOfLabel } from './statementTotalLabels';
import { numOrNull } from '@/src/lib/number';

// ZERO-REVENUE WEEK (stage 5b R1, owner 2026-12-06; week 26/01/16, a lease
// operator's first week). The settlement prints TOTAL REV .00 ("NO ENTRY
// FOR THIS RUN"), the recap prints revenue .00, and the statement prints its
// revenue labels with BLANK values, so TOTAL REVENUE has no value at all.
// TOTAL REVENUE = 0 is derived only when every printed place agrees:
//   (a) the settlement TOTAL REV is printed as zero / NO ENTRY;
//   (b) the recap's revenue row is printed as zero too (so at least TWO
//       printed revenue rows, every one zero);
//   (d) TOTAL STATEMENT = TOTAL OPERATING EXPENSES to the cent;
//   and no revenue value appears anywhere (a revenue line, a load, a
//   statement revenue line or revenue TOTAL).
// The blank statement labels (c) are not exposed by the reader (a blank
// WEEKS cell is dropped), so the rule works whether or not the model copied
// a blank TOTAL REVENUE row. Prime only; anything else -> false (the week
// fails as before, statement_not_read: TOTAL REVENUE).
const REVENUE_ROW = /\bREV(ENUE)?\b/;
const NO_ENTRY = /\bNO ENTRY\b/i;
const REVENUE_TOTAL_FIELDS = new Set(['weekTotalRevenue', 'weekTotalFreightRevenue', 'weekTotalOtherRevenue']);

const printedZero = (v: unknown) => (typeof v === 'string' && NO_ENTRY.test(v)) || numOrNull(v) === 0;
const zeroOrAbsent = (v: unknown) => v == null || v === '' || numOrNull(v) === 0;

// (a) + (b) and no revenue value on the settlement pages.
export function primeZeroRevenueSettlement(s: NonNullable<Extraction['settlement']> | null | undefined): boolean {
  if (!s || !isPrimeCarrier(s.carrier)) return false;
  const rows = (s.settlementTotalLines ?? []).filter((r) => REVENUE_ROW.test(normalizeStatementLabel(r.label ?? '')));
  if (rows.length < 2 || !rows.every((r) => printedZero(r.amount))) return false;
  if (!zeroOrAbsent(s.grossRevenue)) return false;
  if ((s.revenueItems ?? []).some((r) => !zeroOrAbsent(r.amount))) return false;
  if ((s.loads ?? []).some((l) => !zeroOrAbsent(l.revenue))) return false;
  return true;
}

// The whole rule: the settlement side above, no revenue value on the
// statement, and (d).
export function primeZeroRevenueWeek(extraction: Extraction, totals: { totalStatement: number | null; totalOperatingExpenses: number | null }): boolean {
  const s = extraction.settlement;
  if (!primeZeroRevenueSettlement(s)) return false;
  const op = s!.operating ?? {};
  if ((op.lines ?? []).some((l) => l.section === 'revenue' && !zeroOrAbsent(l.amount))) return false;
  if ((op.totalLines ?? []).some((t) => REVENUE_TOTAL_FIELDS.has(totalFieldOfLabel(t.label) ?? '') && !zeroOrAbsent(t.amount))) return false;
  if (totals.totalStatement == null || totals.totalOperatingExpenses == null) return false;
  return Math.round(totals.totalStatement * 100) === Math.round(totals.totalOperatingExpenses * 100);
}
