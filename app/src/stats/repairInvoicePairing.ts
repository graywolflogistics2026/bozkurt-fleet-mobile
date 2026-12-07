// REPAIR INVOICE PAIRING (owner decision 2026-12-06, every carrier).
//
// A repair invoice stapled behind a settlement is read as its own
// maintenance row (source 'settlement', settlementReader/machine.ts
// withAttachment()), while the same invoice is ALSO printed on the
// settlement as a withheld deduction (Prime: SH "Inv# ..."). Counting both
// counts the invoice twice. Inside ONE settlement, such a maintenance row
// is the DETAIL of a withheld repair-type deduction when:
//   1. the row's invoice number appears in the deduction's text, or else
//   2. exactly one unpaired candidate deduction and exactly one unpaired
//      candidate row have the same amount to the cent, and the row has no
//      invoice number of its own (owner 2026-12-07: a row whose number is
//      not in the line is a different invoice, never paired by amount).
// Pairing is one-to-one. A paired row is never deleted; it is only left
// out of the line-side sum (canonicalExpenseBreakdown()). Every other row
// counts as before: the user's own rows (no settlement_id or another
// source), no match, different amounts, several candidates.
import { classIsOutOfProfit } from '@/src/import/lineClass';

export type PairableMaintenance = {
  cost: number | null;
  settlement_id?: string | null;
  source?: string | null;
  invoice_number?: string | null;
};
export type PairableDeduction = {
  amount: number | null;
  settlement_id?: string | null;
  source?: string | null;
  category?: string | null;
  economic_class?: string | null;
  description?: string | null;
  code?: string | null;
};

// Same three categories trueProfit.ts reducesTrueProfit() leaves out.
const NEVER_IN_PROFIT = new Set(['Meals (per diem covered)', 'Advance Repayment', 'Escrow & Deposits']);
const REPAIR_CATEGORIES = new Set(['Maintenance & Repairs', 'Major Repairs & Overhauls', 'Truck Wash & Detailing']);
const INVOICE_TOKEN = /\bINV(OICE)?\b/i;

const cents = (n: number | null | undefined) => Math.round(Number(n ?? 0) * 100);
const alnum = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function isRepairCandidate(d: PairableDeduction): boolean {
  if (!d.settlement_id || d.source !== 'settlement') return false;
  if (cents(d.amount) <= 0) return false;
  if (NEVER_IN_PROFIT.has(d.category ?? '')) return false;
  if (classIsOutOfProfit(d.economic_class)) return false;
  return REPAIR_CATEGORIES.has(d.category ?? '') || INVOICE_TOKEN.test(d.description ?? '');
}

function isInvoiceRow(m: PairableMaintenance): boolean {
  return !!m.settlement_id && m.source === 'settlement' && cents(m.cost) > 0;
}

// An invoice number short enough to be a shop prefix never pairs alone.
const MIN_INVOICE_CHARS = 6;

// The maintenance rows (same objects) that are the detail of a deduction.
export function pairedInvoiceRows<M extends PairableMaintenance>(maintenance: M[], deductions: PairableDeduction[]): Set<M> {
  const paired = new Set<M>();
  const bySettlement = new Map<string, { rows: M[]; deds: PairableDeduction[] }>();
  for (const m of maintenance) {
    if (!isInvoiceRow(m)) continue;
    const g = bySettlement.get(m.settlement_id as string) ?? { rows: [], deds: [] };
    g.rows.push(m);
    bySettlement.set(m.settlement_id as string, g);
  }
  for (const d of deductions) {
    if (!isRepairCandidate(d)) continue;
    const g = bySettlement.get(d.settlement_id as string);
    if (g) g.deds.push(d);
  }
  for (const { rows, deds } of bySettlement.values()) {
    const usedDeds = new Set<PairableDeduction>();
    // 1. Invoice number (one-to-one: only a single unpaired match pairs).
    for (const m of rows) {
      const inv = alnum(m.invoice_number);
      if (inv.length < MIN_INVOICE_CHARS) continue;
      const hits = deds.filter((d) => !usedDeds.has(d) && alnum(d.description).includes(inv));
      if (hits.length !== 1) continue;
      usedDeds.add(hits[0]);
      paired.add(m);
    }
    // 2. Same amount, exactly one of each left; numbered rows pair only by number.
    const openRows = rows.filter((m) => !paired.has(m));
    const openDeds = deds.filter((d) => !usedDeds.has(d));
    for (const m of openRows) {
      if (alnum(m.invoice_number).length >= MIN_INVOICE_CHARS) continue;
      const c = cents(m.cost);
      const sameRows = openRows.filter((x) => cents(x.cost) === c);
      const sameDeds = openDeds.filter((d) => cents(d.amount) === c);
      if (sameRows.length !== 1 || sameDeds.length !== 1) continue;
      paired.add(m);
    }
  }
  return paired;
}

// The maintenance rows that count: every row except paired invoice details.
export function maintenanceNotPaired<M extends PairableMaintenance>(maintenance: M[], deductions: PairableDeduction[]): M[] {
  const paired = pairedInvoiceRows(maintenance, deductions);
  return paired.size === 0 ? maintenance : maintenance.filter((m) => !paired.has(m));
}
