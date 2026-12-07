// REPAIR INVOICE PAIRING (owner decision 2026-12-06): a settlement's
// attached repair invoice is the detail of its withheld repair line.
import { computeKpis } from '@/src/stats/kpi';
import { canonicalExpenseBreakdown } from '@/src/stats/trueProfit';
import { pairedInvoiceRows } from '@/src/stats/repairInvoicePairing';

const S = 's1';
const ded = (over: Record<string, unknown> = {}) => ({ id: 'd' + Math.random(), settlement_id: S, truck_id: 't', ded_date: '2026-07-17', code: 'SH', description: 'Inv# 001060-3534498', amount: 15, category: null, source: 'settlement', tax_deductible: false, economic_class: 'EXPENSE_VARIABLE', ...over }) as any;
const inv = (over: Record<string, unknown> = {}) => ({ id: 'm' + Math.random(), settlement_id: S, truck_id: 't', service_date: '2026-07-17', description: 'WASH EQUIPMENT', cost: 15, source: 'settlement', invoice_number: null, ...over }) as any;
const lineSide = (deds: any[], maint: any[]) => canonicalExpenseBreakdown(deds, [], maint, [], []).total;

describe('pairing rule', () => {
  test('same invoice number pairs (even when amounts differ)', () => {
    const m = inv({ invoice_number: '3534498', cost: 15.4 });
    expect(pairedInvoiceRows([m], [ded()]).has(m)).toBe(true);
  });
  test('same amount, exactly one of each: pairs', () => {
    const m = inv();
    expect(pairedInvoiceRows([m], [ded()]).has(m)).toBe(true);
    expect(lineSide([ded()], [m])).toBe(15);
  });
  test('(iii) two equal deductions, or two equal invoice rows: counts as today', () => {
    expect(lineSide([ded(), ded({ description: 'Inv# 001060-1111111' })], [inv()])).toBe(45);
    expect(lineSide([ded()], [inv(), inv()])).toBe(45);
  });
  test('(iv) different amounts and no invoice number: counts as today', () => {
    expect(lineSide([ded()], [inv({ cost: 15.01 })])).toBeCloseTo(30.01, 2);
  });
  test('a shop prefix alone never pairs by invoice number; the amount rule still needs one of each', () => {
    const m = inv({ invoice_number: '001060', cost: 20 });
    expect(pairedInvoiceRows([m], [ded(), ded({ description: 'Inv# 001060-2222222' })]).size).toBe(0);
  });
  test('the invoice number pairs one-to-one when two deductions share an amount', () => {
    const m = inv({ invoice_number: '001060-3534498' });
    const a = ded();
    const b = ded({ description: 'Inv# 001060-2222222' });
    expect(pairedInvoiceRows([m], [a, b]).has(m)).toBe(true);
    expect(lineSide([a, b], [m])).toBe(30);
  });
  test('the user\'s own rows, other settlements and non-candidates count as today', () => {
    expect(lineSide([ded()], [inv({ source: 'manual' })])).toBe(30);
    expect(lineSide([ded()], [inv({ settlement_id: null })])).toBe(30);
    expect(lineSide([ded()], [inv({ settlement_id: 's2' })])).toBe(30);
    // A deduction that never reduces profit is no candidate.
    expect(lineSide([ded({ economic_class: 'REFUNDABLE_FUND' })], [inv()])).toBe(15);
    expect(lineSide([ded({ economic_class: null, category: 'Escrow & Deposits' })], [inv()])).toBe(15);
    // Not repair-type: no repair category and no invoice text.
    expect(lineSide([ded({ description: 'QUALCOMM COST', code: 'QC' })], [inv()])).toBe(30);
    // A repair category is enough without invoice text.
    expect(lineSide([ded({ description: 'SHOP LABOR', category: 'Maintenance & Repairs' })], [inv()])).toBe(15);
  });
  test('(v) fuel guard and tolls unchanged', () => {
    const fuel = [{ amount: 100, settlement_id: S, fuel_type: 'tractor', purchase_date: '2026-07-17' }];
    const fuelLine = ded({ code: 'UF', description: 'TRACTOR FUEL', amount: 100, category: 'Fuel & DEF' });
    const b = canonicalExpenseBreakdown([fuelLine, ded()], fuel, [inv()], [{ amount: 7 }], []);
    expect([b.deductionsTotal, b.fuelTotal, b.maintenanceTotal, b.tollsTotal, b.total]).toEqual([115, 0, 0, 7, 122]);
  });
});

test('(ii) a week not backed by a statement: expenses 30 -> 15, profit 2,970 -> 2,985 (documented change; no real week has it)', () => {
  const k = computeKpis({
    trucks: [{ id: 't' } as any],
    settlements: [{ id: S, user_id: 'u', truck_id: 't', week_ending: '2026-07-17', carrier: 'ACME TRUCKING', gross: 3000, net_pay: 2985, statement: null, miles: 1000 } as any],
    loads: [], fuelPurchases: [], tolls: [], reimbursements: [],
    deductions: [ded({ code: null, description: 'SHOP INVOICE 3534498' })],
    maintenanceRecords: [inv()],
    truckScope: 't',
    window: { startIso: '2026-07-11', endIso: '2026-07-17' },
  });
  expect([k.expenses.total, k.net]).toEqual([15, 2985]);
  // CPM uses the same pairing: 15.00 over 1,000 miles.
  expect(k.cpm).toBe(0.015);
});

// Owner 2026-12-07: a row with its own invoice number pairs only by number.
test('a numbered row whose number is not in the line never pairs by amount', () => {
  const ded = { amount: 55, settlement_id: 's', source: 'settlement', category: null, economic_class: 'EXPENSE_VARIABLE', description: 'Inv# 000000-3333333' };
  expect(pairedInvoiceRows([{ cost: 55, settlement_id: 's', source: 'settlement', invoice_number: '000000-4444444' }], [ded]).size).toBe(0);
  expect(pairedInvoiceRows([{ cost: 55, settlement_id: 's', source: 'settlement', invoice_number: null }], [ded]).size).toBe(1);
  expect(pairedInvoiceRows([{ cost: 55, settlement_id: 's', source: 'settlement', invoice_number: '3333333' }], [ded]).size).toBe(1);
});
