// ACCOUNTANT PACKAGE: REPAIR INVOICE COUNTED ONCE (owner 2026-12-07).
// An invoice attached behind a settlement (maintenance row, source
// 'settlement') is the detail of its withheld repair line (SH "Inv# ...").
// The package lists the line, never the paired invoice row too. Both are
// settlement-withheld, so the out-of-pocket view never changes
// (invariant #1). Real-shaped lease weeks; invoice numbers are synthetic.
import { buildLineItems, buildScheduleCTotals, type AccountantScope } from '@/src/stats/accountantPackage';
import type { Deduction, MaintenanceRecord } from '@/src/types/db';

const SCOPES: AccountantScope[] = ['outOfPocket', 'withheld', 'combined'];
const r2 = (n: number) => Math.round(n * 100) / 100;

const sh = (id: string, settlementId: string, date: string, amount: number, description: string) =>
  ({ id, settlement_id: settlementId, truck_id: 't', ded_date: date, code: 'SH', description, amount, category: null, source: 'settlement', tax_deductible: false, economic_class: 'EXPENSE_VARIABLE', direction: 'charge', payment_method: null }) as unknown as Deduction;
const invoice = (id: string, settlementId: string | null, date: string, cost: number, invoiceNumber: string | null, source: 'settlement' | 'manual' = 'settlement') =>
  ({ id, settlement_id: settlementId, truck_id: 't', service_date: date, description: 'Shop invoice', service_type: null, cost, source, invoice_number: invoiceNumber, vendor: null }) as unknown as MaintenanceRecord;
// The owner's own out-of-pocket rows, so that view is not trivially empty.
const OWN_DED = { id: 'own-d', settlement_id: null, truck_id: 't', ded_date: '2026-07-20', description: 'Wiper blades', amount: 42.5, category: 'Maintenance & Repairs', source: 'manual', tax_deductible: true, economic_class: null, payment_method: 'Business Credit Card' } as unknown as Deduction;
const OWN_MAINT = invoice('own-m', null, '2026-10-24', 210, '900100', 'manual');

function views(deductions: Deduction[], maintenance: MaintenanceRecord[], month: number) {
  const out: Record<string, number> = {};
  for (const scope of SCOPES) {
    const items = buildLineItems(deductions, [], maintenance, [], 2026, month, scope, []);
    // The category table must read the same filtered rows.
    const totals = buildScheduleCTotals(items, []);
    const listed = r2(items.filter((i) => i.deductible).reduce((a, i) => a + i.amount, 0));
    const table = r2(totals.reduce((a, x) => a + x.amount, 0));
    expect(table).toBe(listed);
    out[scope] = table;
  }
  return out;
}

describe('26/07/17 shape: SH 15.00 + the attached 15.00 invoice row', () => {
  const deds = [sh('sh0717', 's0717', '2026-07-17', 15, 'Inv# 000000-1111111'), OWN_DED];
  const maint = [invoice('m0717', 's0717', '2026-07-17', 15, null)];
  test('withheld and combined 15.00 (was 30.00); out-of-pocket unchanged', () => {
    expect(views(deds, maint, 7)).toEqual({ outOfPocket: 42.5, withheld: 15, combined: 57.5 });
    // Without the invoice row the views are the same: the line already counts it.
    expect(views(deds, [], 7)).toEqual({ outOfPocket: 42.5, withheld: 15, combined: 57.5 });
  });
  test('the line stays listed; the paired invoice row is not', () => {
    const items = buildLineItems(deds, [], maint, [], 2026, 7, 'withheld', []);
    expect(items.map((i) => [i.kind, i.amount])).toEqual([['deduction', 15]]);
  });
});

describe('26/10/23 shape: SH 380.03 and SH 55.00', () => {
  const deds = [sh('sh1', 's1023', '2026-10-23', 380.03, 'Inv# 000000-2222222'), sh('sh2', 's1023', '2026-10-23', 55, 'Inv# 000000-3333333')];
  test('without attached invoice rows: 435.03 withheld (unchanged)', () => {
    expect(views(deds, [OWN_MAINT], 10)).toEqual({ outOfPocket: 210, withheld: 435.03, combined: 645.03 });
  });
  test('with both invoices attached (numbers in the lines): 435.03, not 870.06', () => {
    const maint = [invoice('i1', 's1023', '2026-10-23', 380.03, '000000-2222222'), invoice('i2', 's1023', '2026-10-23', 55, '000000-3333333'), OWN_MAINT];
    expect(views(deds, maint, 10)).toEqual({ outOfPocket: 210, withheld: 435.03, combined: 645.03 });
  });
});

describe('what still counts', () => {
  test('an unpaired maintenance row from a settlement still counts (withheld and combined)', () => {
    const deds = [sh('sh', 's', '2026-10-23', 55, 'Inv# 000000-3333333')];
    const maint = [invoice('i', 's', '2026-10-23', 55, '000000-3333333'), invoice('other', 's', '2026-10-23', 120, null)];
    expect(views(deds, maint, 10)).toEqual({ outOfPocket: 0, withheld: 175, combined: 175 });
  });
  test('two different invoices with the same amount do not pair by amount when the numbers differ', () => {
    const deds = [sh('sh', 's', '2026-10-23', 55, 'Inv# 000000-3333333')];
    const maint = [invoice('i', 's', '2026-10-23', 55, '000000-4444444')];
    expect(views(deds, maint, 10)).toEqual({ outOfPocket: 0, withheld: 110, combined: 110 });
  });
  test('out-of-pocket view is identical with and without any settlement invoice rows', () => {
    const deds = [sh('sh', 's', '2026-10-23', 55, 'Inv# 000000-3333333'), { ...OWN_DED, ded_date: '2026-10-20' } as Deduction];
    const maint = [invoice('i', 's', '2026-10-23', 55, null), OWN_MAINT];
    const a = buildLineItems(deds, [], maint, [], 2026, 10, 'outOfPocket', []);
    const b = buildLineItems(deds, [], [OWN_MAINT], [], 2026, 10, 'outOfPocket', []);
    expect(a).toEqual(b);
    expect(a.map((i) => i.id).sort()).toEqual(['own-d', 'own-m']);
  });
});
