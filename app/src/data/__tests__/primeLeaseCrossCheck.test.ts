// PRIME LEASE ACCRUALS IN THE LINE-VS-STATEMENT CROSS-CHECK (owner
// 2026-12-06): the five lease weeks with a printed EXCESS MILE/TIRE AMOUNT
// showed "the line items differ" because the statement's ACCRUAL & REIMB
// FOR TIRE EXP / ACCRUAL EXCESS MILEAGE have no settlement line row.
// src/stats/primeAccrualCrossCheck.ts. Fixture: leaseReadingWithStatement()
// (what is real and what is synthetic is listed there).
import type { Extraction } from '@/src/import/types';

let mockClient: ReturnType<typeof import('./fakeSupabase').createFakeSupabase>;
jest.mock('@/src/lib/supabase', () => ({
  get supabase() {
    return mockClient;
  },
}));
jest.mock('expo-file-system', () => ({
  File: class {
    async bytes() {
      return new Uint8Array();
    }
  },
}));

import { createFakeSupabase } from './fakeSupabase';
import { saveExtraction } from '@/src/data/aiImportSave';
import { sanitizeExtraction } from '@/src/import/sanitizeExtraction';
import { computeKpis } from '@/src/stats/kpi';
import { printedExcessMileTireToStore, primeProvenAccrualNet, storedExcessMileTireOf } from '@/src/stats/primeAccrualCrossCheck';
import { addDays, readThrough } from '@/src/settlementReader/__tests__/fixtures/runReader';
import { LEASE_WEEKS, leaseReading, leaseReadingWithStatement, leaseWeek, type LeaseWeek } from '@/src/settlementReader/__tests__/fixtures/primeLeaseWeeks';
import { readingToExtraction } from '@/src/settlementReader/toExtraction';

const USER = 'user-lease';
const TRUCK = 'truck-lease';
const r2 = (n: number) => Math.round(n * 100) / 100;

// The Prime codes these weeks print (docs/CARRIER_CODES.md), the truck
// leased from the carrier, and the owner's answers for ND and NE
// (Business expense, 2026-12-06).
const code = (c: string, label: string, category: string, ded: boolean, cls: string) => ({
  carrier: 'PRIME INC', code: c, sub_code: null, label, description: null, category, is_deductible: ded, income_or_chargeback: null, notes: null, economic_class: cls, class_when_charge: null,
});
const CODES = [
  code('NP', 'TRUCK PAYMENT', 'Truck/Trailer Payments', true, 'TRUCK_PAYMENT'),
  code('AP', 'APU RENTAL PYMT', 'Lease & Rent', true, 'EXPENSE_FIXED'),
  code('PB', 'P/B ADJUSTMENT', 'Escrow & Deposits', false, 'REFUNDABLE_FUND'),
  code('UF', 'TRACTOR FUEL', 'Fuel & DEF', true, 'EXPENSE_VARIABLE'),
  code('CS', 'COMPANY STORE', 'Truck Supplies & Equipment', true, 'EXPENSE_VARIABLE'),
];

function read(w: LeaseWeek, opts: { accrualRows?: boolean } = {}): Extraction {
  const t = readThrough(leaseReadingWithStatement(w, opts), { pages: 8, lastContentPage: 6, cashFlowPrinted: true, importDate: addDays(w.weekEnding, 1) });
  expect(t.progress.state).toBe('ready');
  return sanitizeExtraction(t.extraction!);
}

async function save(w: LeaseWeek, opts: { accrualRows?: boolean } = {}) {
  mockClient = createFakeSupabase({
    profiles: [{ user_id: USER, business_balance: 0 }],
    trucks: [{ id: TRUCK, user_id: USER, unit_number: null, ownership: 'leased' }],
    carrier_code_maps: CODES,
    category_learning_rules: [
      { user_id: USER, keyword: 'ND', category: 'Repairs & Maintenance', carrier: 'PRIME INC', economic_class: 'EXPENSE_VARIABLE' },
      { user_id: USER, keyword: 'NE', category: 'Lease & Rent', carrier: 'PRIME INC', economic_class: 'EXPENSE_FIXED' },
    ],
  });
  await saveExtraction({ importDate: addDays(w.weekEnding, 1), extraction: read(w, opts), userId: USER, truckId: TRUCK, driverId: null, driverShareAmount: null, fileUri: null, fileExt: 'pdf', mediaType: 'application/pdf', createContribution: false });
  return mockClient.__store as Record<string, any[]>;
}

function kpi(store: Record<string, any[]>, iso: string, settlements = store.settlements) {
  return computeKpis({
    trucks: [{ id: TRUCK, unit_number: null } as any],
    settlements,
    loads: store.loads ?? [],
    deductions: store.deductions ?? [],
    fuelPurchases: store.fuel_purchases ?? [],
    maintenanceRecords: store.maintenance_records ?? [],
    tolls: store.tolls ?? [],
    reimbursements: store.reimbursements ?? [],
    truckScope: TRUCK,
    window: { startIso: addDays(iso, -6), endIso: iso },
  });
}

const withPrinted = (store: Record<string, any[]>, change: (p: Record<string, unknown>) => void) =>
  store.settlements.map((s) => {
    const printed = { ...s.statement.printed };
    change(printed);
    return { ...s, statement: { ...s.statement, printed } };
  });

describe('the five lease weeks with a printed EXCESS MILE/TIRE AMOUNT', () => {
  test.each(LEASE_WEEKS.map((w) => w.weekEnding))('%s: line details saved, no cross-check, profit and deposit as printed', async (iso) => {
    const w = leaseWeek(iso);
    const store = await save(w);
    const s = store.settlements[0];
    expect(s.statement.linesNotSaved ?? false).toBe(false);
    expect((store.deductions ?? []).length).toBeGreaterThan(0);
    // Stored as printed, signed.
    expect(s.statement.printed.excessMileTire).toBe(w.excessMileTire);
    const k = kpi(store, iso);
    expect(k.bridge.crossChecks).toEqual([]);
    expect(k.explanation!.mismatchWeeks).toBe(0);
    expect(r2(k.deposits)).toBe(w.deposit);
    expect(k.bridge.difference).toBe(0);
  });

  test('26/06/26: expenses 6,522.06, profit 10,920.51, deposit 10,887.68 (the device figures)', async () => {
    const store = await save(leaseWeek('2026-06-26'));
    const k = kpi(store, '2026-06-26');
    expect([r2(k.gross), r2(k.expenses.total), r2(k.net), r2(k.deposits)]).toEqual([17442.57, 6522.06, 10920.51, 10887.68]);
  });

  test('26/10/23 deductions as printed: NP 1,145.00, AP 75.00, ND 24.78, NE 30.00 and the bond 35.00 are their own rows', async () => {
    const store = await save(leaseWeek('2026-10-23'));
    const amounts = (store.deductions ?? []).map((d: any) => r2(Number(d.amount))).sort((a: number, b: number) => a - b);
    expect(amounts).toEqual([24.78, 30, 35, 75, 1145, 2714.26]);
    expect(r2(kpi(store, '2026-10-23').net)).toBe(967.62);
  });

  test('a week saved before the amount was stored: derived from the stored printed figures, same result', async () => {
    for (const w of LEASE_WEEKS) {
      const store = await save(w);
      const old = withPrinted(store, (p) => delete p.excessMileTire);
      expect(storedExcessMileTireOf(old[0].statement)).toBe(w.excessMileTire);
      expect(kpi(store, w.weekEnding, old).bridge.crossChecks).toEqual([]);
    }
  });
});

describe('a difference the settlement does not prove still shows', () => {
  test('printed 80.00- against an accrual net of 74.02: the cross-check fires with 74.02', async () => {
    const store = await save(leaseWeek('2026-10-23'));
    const k = kpi(store, '2026-10-23', withPrinted(store, (p) => (p.excessMileTire = -80)));
    expect(k.bridge.crossChecks.map((c) => c.difference)).toEqual([-74.02]);
    expect(k.explanation!.mismatchWeeks).toBe(1);
    // Profit, deposit and the bridge are the statement's either way.
    expect([r2(k.net), r2(k.deposits), k.bridge.difference]).toEqual([967.62, 937.4, 0]);
  });

  test('the same magnitude in the wrong direction (74.02 paid, not withheld): fires', async () => {
    const store = await save(leaseWeek('2026-10-23'));
    expect(kpi(store, '2026-10-23', withPrinted(store, (p) => (p.excessMileTire = 74.02))).bridge.crossChecks.map((c) => c.difference)).toEqual([-74.02]);
  });

  test('derived amount off by one cent (an older week): fires', async () => {
    const store = await save(leaseWeek('2026-06-26'));
    const old = withPrinted(store, (p) => {
      delete p.excessMileTire;
      p.netDue = r2((p.netDue as number) + 0.01);
    });
    expect(kpi(store, '2026-06-26', old).bridge.crossChecks.map((c) => c.difference)).toEqual([-193.86]);
  });

  test('derived amount with net due not stored: nothing added, fires', async () => {
    const store = await save(leaseWeek('2026-06-26'));
    const old = withPrinted(store, (p) => {
      delete p.excessMileTire;
      p.netDue = null;
    });
    expect(kpi(store, '2026-06-26', old).bridge.crossChecks.map((c) => c.difference)).toEqual([-193.86]);
  });

  test('a week with no saved line rows still says "needs a look"', async () => {
    const store = await save(leaseWeek('2026-10-23'));
    const k = kpi({ ...store, deductions: [], reimbursements: [] }, '2026-10-23');
    expect(k.bridge.crossChecks.map((c) => c.difference)).toEqual([r2(-3798.65 + 74.02)]);
    expect(k.explanation!.case).toBe('extractionMismatch');
  });
});

describe('unchanged behaviour', () => {
  test('a Prime statement with no accrual rows but a printed amount: nothing added (the difference as before)', async () => {
    const store = await save(leaseWeek('2026-10-23'), { accrualRows: false });
    const s = store.settlements[0];
    expect(s.statement.printed.excessMileTire).toBe(-74.02);
    const k = kpi(store, '2026-10-23');
    expect(k.bridge.crossChecks.map((c) => c.difference)).toEqual([-74.02]);
    expect(r2(k.net)).toBe(967.62);
  });

  test('a non-Prime carrier: never the term, and nothing stored', async () => {
    const store = await save(leaseWeek('2026-10-23'));
    const other = store.settlements.map((s) => ({ ...s, carrier: 'OTHER CARRIER LLC' }));
    expect(kpi(store, '2026-10-23', other).bridge.crossChecks.map((c) => c.difference)).toEqual([-74.02]);
    const ledger = [{ label: 'ACCRUAL & REIMB FOR TIRE EXP', contribution: 90.37 }, { label: 'ACCRUAL EXCESS MILEAGE', contribution: -16.35 }];
    expect(primeProvenAccrualNet({ carrier: 'OTHER CARRIER LLC', statement: store.settlements[0].statement }, ledger)).toBe(0);
    expect(primeProvenAccrualNet({ statement: { ...store.settlements[0].statement, prime: null } }, ledger)).toBe(0);
    expect(primeProvenAccrualNet({ carrier: 'PRIME INC.', statement: store.settlements[0].statement }, ledger)).toBe(74.02);
    const meta = { pagesTotal: 6, contentPages: [1, 2, 3, 4, 5, 6], attachmentPages: [] };
    expect(printedExcessMileTireToStore(readingToExtraction(leaseReading(leaseWeek('2026-10-23'), { carrier: 'OTHER CARRIER LLC' }), meta))).toBeNull();
  });

  test('the two printed places disagree: nothing stored', () => {
    const meta = { pagesTotal: 6, contentPages: [1, 2, 3, 4, 5, 6], attachmentPages: [] };
    expect(printedExcessMileTireToStore(readingToExtraction(leaseReading(leaseWeek('2026-10-23'), { recap: '74.03-' }), meta))).toBeNull();
    expect(printedExcessMileTireToStore(readingToExtraction(leaseReading(leaseWeek('2026-10-23'), { accounts: null }), meta))).toBe(-74.02);
  });
});
