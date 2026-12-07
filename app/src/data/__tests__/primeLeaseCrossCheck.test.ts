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

  test('a week with no saved line rows is still flagged (neutral: saved from the statement alone)', async () => {
    const store = await save(leaseWeek('2026-10-23'));
    const k = kpi({ ...store, deductions: [], reimbursements: [] }, '2026-10-23');
    expect(k.bridge.crossChecks.map((c) => c.difference)).toEqual([r2(-3798.65 + 74.02)]);
    expect(k.bridge.crossChecks.map((c) => c.kind)).toEqual(['notSaved']);
    expect([k.explanation!.case, k.explanation!.tone, k.explanation!.notSavedWeeks, k.explanation!.mismatchWeeks]).toEqual(['linesNotSaved', 'info', 1, 0]);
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

// WORDING (owner 2026-12-06): a week saved from the statement alone is
// neutral information, saved rows that differ stay amber; the two are
// counted apart and "this needs a look" is gone. Detection and every
// number are unchanged.
import en from '@/src/i18n/locales/en.json';
import { explanationSentence } from '@/src/stats/profitExplainerText';

function tEn(key: string, opts: Record<string, unknown> = {}): string {
  const pick = (k: string) => k.split('.').reduce<any>((o, p) => (o == null ? undefined : o[p]), en);
  const plural = typeof opts.count === 'number' ? pick(`${key}_${opts.count === 1 ? 'one' : 'other'}`) : undefined;
  const text = plural ?? pick(key);
  if (typeof text !== 'string') throw new Error(`missing ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, n) => String(opts[n]));
}
const money = (n: number) => `$${n.toFixed(2)}`;

async function saveMany(weeks: LeaseWeek[]) {
  mockClient = createFakeSupabase({
    profiles: [{ user_id: USER, business_balance: 0 }],
    trucks: [{ id: TRUCK, user_id: USER, unit_number: null, ownership: 'leased' }],
    carrier_code_maps: CODES,
    category_learning_rules: [
      { user_id: USER, keyword: 'ND', category: 'Repairs & Maintenance', carrier: 'PRIME INC', economic_class: 'EXPENSE_VARIABLE' },
      { user_id: USER, keyword: 'NE', category: 'Lease & Rent', carrier: 'PRIME INC', economic_class: 'EXPENSE_FIXED' },
    ],
  });
  for (const w of weeks) {
    await saveExtraction({ importDate: addDays(w.weekEnding, 1), extraction: read(w), userId: USER, truckId: TRUCK, driverId: null, driverShareAmount: null, fileUri: null, fileExt: 'pdf', mediaType: 'application/pdf', createContribution: false });
  }
  return mockClient.__store as Record<string, any[]>;
}

const PERIOD = { startIso: '2026-06-20', endIso: '2026-10-23' };
function periodKpi(store: Record<string, any[]>) {
  return computeKpis({
    trucks: [{ id: TRUCK, unit_number: null } as any],
    settlements: store.settlements,
    loads: store.loads ?? [],
    deductions: store.deductions ?? [],
    fuelPurchases: store.fuel_purchases ?? [],
    maintenanceRecords: store.maintenance_records ?? [],
    tolls: store.tolls ?? [],
    reimbursements: store.reimbursements ?? [],
    truckScope: TRUCK,
    window: PERIOD,
  });
}
const idOf = (store: Record<string, any[]>, iso: string) => store.settlements.find((s) => s.week_ending === iso)!.id;

describe('banner wording: saved from the statement alone vs saved rows that differ', () => {
  test('both cases in one period, and nothing for a week with no difference', async () => {
    const store = await saveMany([leaseWeek('2026-06-26'), leaseWeek('2026-07-17'), leaseWeek('2026-10-23')]);
    const id0626 = idOf(store, '2026-06-26');
    const id1023 = idOf(store, '2026-10-23');
    // 06/26: no saved line rows. 10/23: a printed amount its accruals do not prove.
    const changed = {
      ...store,
      deductions: store.deductions.filter((d) => d.settlement_id !== id0626),
      reimbursements: store.reimbursements.filter((r) => r.settlement_id !== id0626),
      settlements: store.settlements.map((s) => (s.id === id1023 ? { ...s, statement: { ...s.statement, printed: { ...s.statement.printed, excessMileTire: -80 } } } : s)),
    };
    const before = periodKpi(store);
    const k = periodKpi(changed);
    expect(k.bridge.crossChecks.map((c) => [c.weekEnding, c.kind, c.difference])).toEqual([
      ['2026-06-26', 'notSaved', r2(-6522.06 + 193.86)],
      ['2026-10-23', 'differs', -74.02],
    ]);
    // 07/17 has no difference: no entry. Numbers are the statement's either way.
    expect([r2(k.net), r2(k.deposits), k.bridge.difference]).toEqual([r2(before.net), r2(before.deposits), 0]);
    const e = k.explanation!;
    expect([e.case, e.tone, e.mismatchWeeks, e.notSavedWeeks]).toEqual(['extractionMismatch', 'warning', 1, 1]);
    expect(explanationSentence(e, tEn, money, 'period')).toBe(
      'On 1 week some saved line details differ from the statement. Line details for 1 week were not saved because they did not match the statement. Your profit is correct: it comes from the printed statement.'
    );
    // The sheet: one line per week, each case its own text.
    expect(tEn('dashboard.profitBridge.crossCheck', { amount: money(74.02), date: '10/23/2026' })).toBe(
      'Some saved line details differ from the statement by $74.02 (week of 10/23/2026). Your profit is correct: it comes from the printed statement.'
    );
    expect(tEn('dashboard.profitBridge.notSaved', { date: '6/26/2026' })).toBe(
      'Line details for the week of 6/26/2026 were not saved because they did not match the statement. Your profit is correct: it comes from the printed statement.'
    );
  });

  test('only weeks saved from the statement alone: neutral information, counted as weeks', async () => {
    const store = await saveMany([leaseWeek('2026-06-26'), leaseWeek('2026-07-17'), leaseWeek('2026-10-23')]);
    const keep = new Set([idOf(store, '2026-07-17')]);
    const k = periodKpi({ ...store, deductions: store.deductions.filter((d) => keep.has(d.settlement_id)), reimbursements: store.reimbursements.filter((r) => keep.has(r.settlement_id)) });
    expect(k.bridge.crossChecks.map((c) => c.kind)).toEqual(['notSaved', 'notSaved']);
    const e = k.explanation!;
    expect([e.case, e.tone, e.mismatchWeeks, e.notSavedWeeks]).toEqual(['linesNotSaved', 'info', 0, 2]);
    expect(explanationSentence(e, tEn, money, 'period')).toBe(
      'Line details for 2 weeks were not saved because they did not match the statement. Your profit is correct: it comes from the printed statement.'
    );
  });

  test('statement.linesNotSaved counts as saved from the statement alone even with a kept PR row', async () => {
    const store = await saveMany([leaseWeek('2026-10-23')]);
    const flagged = { ...store, settlements: store.settlements.map((s) => ({ ...s, statement: { ...s.statement, linesNotSaved: true } })), deductions: store.deductions.slice(0, 1) };
    expect(periodKpi(flagged).bridge.crossChecks.map((c) => c.kind)).toEqual(['notSaved']);
  });

  test('no week with a difference: no banner', async () => {
    const store = await saveMany([leaseWeek('2026-06-26'), leaseWeek('2026-07-17'), leaseWeek('2026-10-23')]);
    const k = periodKpi(store);
    expect(k.bridge.crossChecks).toEqual([]);
    expect(k.explanation!.case).not.toMatch(/extractionMismatch|linesNotSaved/);
  });

  test('"this needs a look" is gone from every locale', () => {
    for (const loc of ['en', 'es', 'ru', 'tr', 'hi', 'ar', 'uk']) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const j = require(`@/src/i18n/locales/${loc}.json`);
      const texts = [j.profitExplainer.mismatch_one, j.profitExplainer.mismatch_other, j.profitExplainer.notSaved_one, j.profitExplainer.notSaved_other, j.profitExplainer.profitFromStatement, j.dashboard.profitBridge.crossCheck, j.dashboard.profitBridge.notSaved];
      for (const s of texts) expect(typeof s === 'string' && s.length > 0 && !/needs a look/i.test(s)).toBe(true);
    }
  });
});

// 26/10/23 with its OTHER INCOME AND EXPENSE block as printed (two
// sub-blocks): saved WITH its line rows, no warning, no banner.
import { withRealOtherBlock } from '@/src/settlementReader/__tests__/fixtures/primeLeaseWeeks';

test('26/10/23 as printed (sub-blocks): line rows saved, no statement_warning, no cross-check; profit 967.62, deposit 937.40', async () => {
  const w = leaseWeek('2026-10-23');
  mockClient = createFakeSupabase({
    profiles: [{ user_id: USER, business_balance: 0 }],
    trucks: [{ id: TRUCK, user_id: USER, unit_number: null, ownership: 'leased' }],
    carrier_code_maps: CODES,
    category_learning_rules: [
      { user_id: USER, keyword: 'ND', category: 'Repairs & Maintenance', carrier: 'PRIME INC', economic_class: 'EXPENSE_VARIABLE' },
      { user_id: USER, keyword: 'NE', category: 'Lease & Rent', carrier: 'PRIME INC', economic_class: 'EXPENSE_FIXED' },
    ],
  });
  const t = readThrough(withRealOtherBlock(leaseReadingWithStatement(w)), { pages: 8, lastContentPage: 6, cashFlowPrinted: true, importDate: '2026-10-24' });
  await saveExtraction({ importDate: '2026-10-24', extraction: sanitizeExtraction(t.extraction!), userId: USER, truckId: TRUCK, driverId: null, driverShareAmount: null, fileUri: null, fileExt: 'pdf', mediaType: 'application/pdf', createContribution: false });
  const store = mockClient.__store as Record<string, any[]>;
  const s = store.settlements[0];
  expect(s.statement.linesNotSaved ?? false).toBe(false);
  expect(s.statement.reviewReasons.map((r: { reason: string }) => r.reason)).not.toContain('statement_warning');
  expect((store.deductions ?? []).length).toBe(6);
  const k = kpi(store, '2026-10-23');
  expect(k.bridge.crossChecks).toEqual([]);
  expect([r2(k.net), r2(k.deposits), k.bridge.difference]).toEqual([967.62, 937.4, 0]);
});

// REPAIR INVOICE PAIRING (owner 2026-12-06), 26/07/17 shape: the SH
// "Inv# ..." 15.00 line is part of the week's withheld lines, and the
// attached invoice was ALSO saved as a maintenance row (source settlement).
// Computed live from stored rows: no re-import.
test('26/07/17 shape: the attached invoice row is the SH line\'s detail; line side drops 15.00, no cross-check', async () => {
  const store = await save(leaseWeek('2026-07-17'));
  const s = store.settlements[0];
  expect(kpi(store, '2026-07-17').bridge.crossChecks).toEqual([]);
  // Split 15.00 of a counted line into the SH invoice line (the statement still ties).
  const host = store.deductions.find((d: any) => Number(d.amount) > 15 && (d.economic_class === 'EXPENSE_VARIABLE' || d.economic_class === 'EXPENSE_FIXED') && d.category !== 'Fuel & DEF' && !/\bINV/i.test(d.description ?? ''));
  expect(host).toBeDefined();
  host.amount = r2(host.amount - 15);
  store.deductions.push({ id: 'sh', user_id: USER, truck_id: TRUCK, settlement_id: s.id, ded_date: '2026-07-17', code: 'SH', description: 'Inv# 001060-3534498', amount: 15, category: null, source: 'settlement', tax_deductible: false, economic_class: 'EXPENSE_VARIABLE', direction: 'charge' });
  expect(kpi(store, '2026-07-17').bridge.crossChecks).toEqual([]);
  const invoice = { id: 'm1', user_id: USER, truck_id: TRUCK, settlement_id: s.id, service_date: '2026-07-17', description: 'WASH EQUIPMENT', cost: 15, source: 'settlement', invoice_number: null };
  store.maintenance_records = [invoice];
  const k = kpi(store, '2026-07-17');
  expect(k.bridge.crossChecks).toEqual([]);
  // The same row entered by the owner (not from the settlement) still counts.
  store.maintenance_records = [{ ...invoice, source: 'manual' }];
  expect(kpi(store, '2026-07-17').bridge.crossChecks.map((c) => c.difference)).toEqual([15]);
  // Profit is the statement's either way.
  expect(r2(k.net)).toBe(r2(kpi(store, '2026-07-17').net));
});

// HOME TIRE-FUND TIE (owner 2026-12-06): the LTD cell of the TOTAL rows is
// stored at save (statement.ltd); no number reads it except the Home tile.
test('26/10/23 save stores TOTAL TIRES LTD as printed; profit and deposit unchanged', async () => {
  const w = leaseWeek('2026-10-23');
  const reading = leaseReadingWithStatement(w);
  const rows = reading.statement!.rows.map((r) => (r.label === 'TOTAL TIRES' ? { ...r, ytd: '4,496.90-', ltd: '4,496.90-' } : r));
  mockClient = createFakeSupabase({
    profiles: [{ user_id: USER, business_balance: 0 }],
    trucks: [{ id: TRUCK, user_id: USER, unit_number: null, ownership: 'leased' }],
    carrier_code_maps: CODES,
  });
  const t = readThrough({ ...reading, statement: { ...reading.statement!, rows } }, { pages: 8, lastContentPage: 6, cashFlowPrinted: true, importDate: '2026-10-24' });
  await saveExtraction({ importDate: '2026-10-24', extraction: sanitizeExtraction(t.extraction!), userId: USER, truckId: TRUCK, driverId: null, driverShareAmount: null, fileUri: null, fileExt: 'pdf', mediaType: 'application/pdf', createContribution: false });
  const store = mockClient.__store as Record<string, any[]>;
  expect(store.settlements[0].statement.ltd).toContainEqual({ label: 'TOTAL TIRES', ltd: -4496.9 });
  const k = kpi(store, '2026-10-23');
  expect([r2(k.net), r2(k.deposits)]).toEqual([967.62, 937.4]);
});
