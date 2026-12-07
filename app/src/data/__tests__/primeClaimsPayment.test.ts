// CP CLAIMS PAYMENTS (owner decision 2026-12-06): a business expense of the
// lease owner (an accident deductible paid in installments, also when his
// driver or trainee caused the accident). The class lives in
// carrier_code_maps (§84 set it to INFORMATIONAL); the change is the
// reviewed SQL in docs/PENDING_SQL.md §90, no app code. These tests pin
// what the app does with each map row.
let mockClient: ReturnType<typeof import('./fakeSupabase').createFakeSupabase>;
jest.mock('@/src/lib/supabase', () => ({ get supabase() { return mockClient; } }));
jest.mock('expo-file-system', () => ({ File: class { async bytes() { return new Uint8Array(); } } }));

import { createFakeSupabase } from './fakeSupabase';
import { saveExtraction } from '@/src/data/aiImportSave';
import { sanitizeExtraction } from '@/src/import/sanitizeExtraction';
import { classifySettlementLines } from '@/src/import/settlementLineClass';
import { computeKpis } from '@/src/stats/kpi';
import { reducesTrueProfit } from '@/src/stats/trueProfit';
import { addDays, readThrough } from '@/src/settlementReader/__tests__/fixtures/runReader';
import { leaseReadingWithStatement, leaseWeek } from '@/src/settlementReader/__tests__/fixtures/primeLeaseWeeks';

const USER = 'user-lease';
const TRUCK = 'truck-lease';
const r2 = (n: number) => Math.round(n * 100) / 100;
const code = (c: string, label: string, category: string | null, ded: boolean | null, cls: string) => ({
  carrier: 'PRIME INC', code: c, sub_code: null, label, description: null, category, is_deductible: ded, income_or_chargeback: null, notes: null, economic_class: cls, class_when_charge: null,
});
const BASE = [
  code('NP', 'TRUCK PAYMENT', 'Truck/Trailer Payments', true, 'TRUCK_PAYMENT'),
  code('AP', 'APU RENTAL PYMT', 'Lease & Rent', true, 'EXPENSE_FIXED'),
  code('PB', 'P/B ADJUSTMENT', 'Escrow & Deposits', false, 'REFUNDABLE_FUND'),
  code('CS', 'COMPANY STORE', 'Truck Supplies & Equipment', true, 'EXPENSE_VARIABLE'),
];
// Today (§52 seed + §84): no category, INFORMATIONAL.
const CP_TODAY = code('CP', 'CLAIMS PAYMENTS', null, null, 'INFORMATIONAL');
// After §90: Misc, deductible, EXPENSE_VARIABLE.
const CP_AFTER = code('CP', 'CLAIMS PAYMENTS', 'Misc', true, 'EXPENSE_VARIABLE');

const cpRow = { code: 'CP', description: 'CLAIMS PAYMENTS', amount: 100, category: null, tax_deductible: false, source: 'settlement' };
const asCodes = (rows: ReturnType<typeof code>[]) =>
  rows.map((r) => ({ carrier: r.carrier, code: r.code, subCode: r.sub_code, label: r.label, description: r.description, category: r.category, isDeductible: r.is_deductible, incomeOrChargeback: r.income_or_chargeback, notes: r.notes, economicClass: r.economic_class, classWhenCharge: r.class_when_charge })) as any;

describe('CP classification', () => {
  test('today: INFORMATIONAL, no category, out of profit', () => {
    const [row] = classifySettlementLines([cpRow], 'PRIME INC', asCodes([CP_TODAY]), [], 'leased').rows;
    expect([row.economic_class, row.category]).toEqual(['INFORMATIONAL', null]);
    expect(reducesTrueProfit(row as any)).toBe(false);
  });
  test('after §90: EXPENSE_VARIABLE, Misc, counts in the line side', () => {
    const [row] = classifySettlementLines([cpRow], 'PRIME INC', asCodes([CP_AFTER]), [], 'leased').rows;
    expect([row.economic_class, row.category, row.tax_deductible]).toEqual(['EXPENSE_VARIABLE', 'Misc', true]);
    expect(reducesTrueProfit(row as any)).toBe(true);
  });
  test('carrier isolation: another carrier\'s CP never takes Prime\'s map', () => {
    const [row] = classifySettlementLines([cpRow], 'ACME TRUCKING', asCodes([CP_AFTER]), [], 'leased').rows;
    expect(row.economic_class).toBeNull();
  });
});

async function save1023(cp: ReturnType<typeof code>) {
  const w = leaseWeek('2026-10-23');
  mockClient = createFakeSupabase({
    profiles: [{ user_id: USER, business_balance: 0 }],
    trucks: [{ id: TRUCK, user_id: USER, unit_number: null, ownership: 'leased' }],
    carrier_code_maps: [...BASE, cp],
    category_learning_rules: [
      { user_id: USER, keyword: 'ND', category: 'Misc', carrier: 'PRIME INC', economic_class: 'EXPENSE_VARIABLE' },
      { user_id: USER, keyword: 'NE', category: 'Misc', carrier: 'PRIME INC', economic_class: 'EXPENSE_VARIABLE' },
    ],
  });
  const t = readThrough(leaseReadingWithStatement(w, { claims: true }), { pages: 8, lastContentPage: 6, cashFlowPrinted: true, importDate: '2026-10-24' });
  expect(t.progress.state).toBe('ready');
  await saveExtraction({ importDate: '2026-10-24', extraction: sanitizeExtraction(t.extraction!), userId: USER, truckId: TRUCK, driverId: null, driverShareAmount: null, fileUri: null, fileExt: 'pdf', mediaType: 'application/pdf', createContribution: false });
  const store = mockClient.__store as Record<string, any[]>;
  const k = computeKpis({
    trucks: [{ id: TRUCK, unit_number: null } as any], settlements: store.settlements, loads: store.loads ?? [], deductions: store.deductions ?? [],
    fuelPurchases: store.fuel_purchases ?? [], maintenanceRecords: store.maintenance_records ?? [], tolls: store.tolls ?? [], reimbursements: store.reimbursements ?? [],
    truckScope: TRUCK, window: { startIso: '2026-10-17', endIso: '2026-10-23' },
  });
  return { store, k };
}

describe('26/10/23 with its CP 100.00 line (statement: CLAIMS PAYMENT 100.00-, MISCELLANEOUS)', () => {
  test('today (INFORMATIONAL): the cross-check differs by 100.00; profit and deposit are the statement\'s', async () => {
    const { store, k } = await save1023(CP_TODAY);
    expect(store.deductions.find((d: any) => d.code === 'CP')).toMatchObject({ economic_class: 'INFORMATIONAL', category: null, amount: 100 });
    expect(k.bridge.crossChecks.map((c) => c.difference)).toEqual([-100]);
    expect([r2(k.net), r2(k.deposits)]).toEqual([967.62, 937.4]);
  });
  test('after §90 (EXPENSE_VARIABLE, Misc): no cross-check; profit and deposit unchanged', async () => {
    const { store, k } = await save1023(CP_AFTER);
    expect(store.deductions.find((d: any) => d.code === 'CP')).toMatchObject({ economic_class: 'EXPENSE_VARIABLE', category: 'Misc', amount: 100 });
    expect(k.bridge.crossChecks).toEqual([]);
    expect([r2(k.net), r2(k.deposits)]).toEqual([967.62, 937.4]);
  });
  test('a row saved before §90 and updated by §90 (d) gives the same result, live from stored rows', async () => {
    const { store } = await save1023(CP_TODAY);
    const row = store.deductions.find((d: any) => d.code === 'CP');
    Object.assign(row, { economic_class: 'EXPENSE_VARIABLE', category: 'Misc', tax_deductible: true });
    const k = computeKpis({
      trucks: [{ id: TRUCK, unit_number: null } as any], settlements: store.settlements, loads: [], deductions: store.deductions,
      fuelPurchases: store.fuel_purchases ?? [], maintenanceRecords: [], tolls: [], reimbursements: store.reimbursements ?? [],
      truckScope: TRUCK, window: { startIso: '2026-10-17', endIso: '2026-10-23' },
    });
    expect(k.bridge.crossChecks).toEqual([]);
    expect(r2(k.net)).toBe(967.62);
  });
});
