// PRIME HELD FUNDS ON HOME (owner decision 2026-12-06, display only).
// Figures: the brother's stored accounts rows on 26/07/17 and 26/10/23.
import { hasPrimeHeldFunds, primeHeldFunds, statementLtdRows, tireEndOf } from '@/src/stats/primeHeldFunds';

const acct = (account: string, balance: number | null, thisWeek: number | null = null) => ({ account, priorBalance: null, thisWeek, balance });
function week(id: string, weekEnding: string, o: { bond: number; tire: number; tireWeek: number; tiresYtd: number | null; excess?: [number, number] }) {
  return {
    id,
    truck_id: 't',
    week_ending: weekEnding,
    carrier: 'PRIME INC.',
    statement: {
      prime: { lines: [{ section: 'other', label: 'ACCRUAL PERFORMANCE BOND', amount: -35 }] },
      ytd: o.tiresYtd == null ? [] : [{ label: 'TOTAL TIRES', weeks: -o.tireWeek, ytd: o.tiresYtd }],
      funds: {
        balanceSheet: [],
        accounts: [
          acct('PERFORMANCE BOND/EMER FUND PAID', o.bond),
          acct('EXCESS MILE', o.excess?.[0] ?? 0, o.excess?.[1] ?? 0),
          acct('CURRENT TIRE', o.tire, o.tireWeek),
          acct('PRIOR TIRE', 1002.67),
        ],
      },
    } as any,
  };
}
const W0717 = week('a', '2026-07-17', { bond: 945, tire: 2557.28, tireWeek: 30.76, tiresYtd: -2588.04 });
const W1023 = week('b', '2026-10-23', { bond: 1435, tire: 4406.53, tireWeek: 90.37, tiresYtd: -4496.9, excess: [494, -16.35] });
const ALL = { startIso: '2026-01-01', endIso: '2026-12-31' };

test('one week (10/23): bond 1,435.00 (+35.00), tire fund 4,406.53 + 90.37 = 4,496.90 (+90.37), prior tire and excess mile never held', () => {
  const f = primeHeldFunds([W1023], 't', { startIso: '2026-10-17', endIso: '2026-10-23' });
  expect(f).toEqual({
    bond: { balance: 1435, added: 35, asOf: '2026-10-23' },
    tire: { balance: 4496.9, added: 90.37, asOf: '2026-10-23' },
    weeks: 1,
  });
});

test('partial import (07/17 and 10/23 only): balances as of the last imported week, additions summed over the imported weeks', () => {
  const f = primeHeldFunds([W0717, W1023], 't', ALL);
  expect(f.bond).toEqual({ balance: 1435, added: 70, asOf: '2026-10-23' });
  expect(f.tire).toEqual({ balance: 4496.9, added: 121.13, asOf: '2026-10-23' });
  expect(f.weeks).toBe(2);
  // A period ending before 10/23: as of 07/17.
  expect(primeHeldFunds([W0717, W1023], 't', { startIso: '2026-07-01', endIso: '2026-09-30' }).tire).toEqual({ balance: 2588.04, added: 30.76, asOf: '2026-07-17' });
});

test('a failed tie shows "—" (null) for the tire fund, and its period additions', () => {
  const off = week('c', '2026-10-23', { bond: 1435, tire: 4406.53, tireWeek: 90.37, tiresYtd: -4496.91 });
  expect(tireEndOf(off)).toBeNull();
  const f = primeHeldFunds([W0717, off], 't', ALL);
  expect([f.tire.balance, f.tire.added]).toEqual([null, null]);
  // The bond is unaffected.
  expect(f.bond.balance).toBe(1435);
  // No TOTAL TIRES YTD read: "—" too.
  expect(tireEndOf(week('d', '2026-10-23', { bond: 1435, tire: 4406.53, tireWeek: 90.37, tiresYtd: null }))).toBeNull();
});

test('a period with no imported week: every figure "—"', () => {
  expect(primeHeldFunds([W0717, W1023], 't', { startIso: '2026-08-01', endIso: '2026-08-31' })).toEqual({
    bond: { balance: null, added: null, asOf: null },
    tire: { balance: null, added: null, asOf: null },
    weeks: 0,
  });
});

test('the same week saved twice counts once', () => {
  const f = primeHeldFunds([W1023, { ...W1023, id: 'b2', truck_id: null }], 't', ALL);
  expect([f.bond.added, f.tire.added, f.weeks]).toEqual([35, 90.37, 1]);
});

test('hidden for a non-Prime account and for a Prime account without stored funds', () => {
  expect(hasPrimeHeldFunds([W1023], 't')).toBe(true);
  expect(hasPrimeHeldFunds([{ ...W1023, carrier: 'ACME TRUCKING' }], 't')).toBe(false);
  expect(hasPrimeHeldFunds([{ ...W1023, statement: { ...W1023.statement, funds: null } }], 't')).toBe(false);
  expect(hasPrimeHeldFunds([{ ...W1023, statement: null }], 't')).toBe(false);
  // NULL-truck rows belong to every truck scope; another truck's do not.
  expect(hasPrimeHeldFunds([{ ...W1023, truck_id: null }], 't')).toBe(true);
  expect(hasPrimeHeldFunds([{ ...W1023, truck_id: 'other' }], 't')).toBe(false);
});

// TIRE FUND TIE WITH THE LTD COLUMN (owner 2026-12-06): YTD restarts every
// January while the fund carries over; LTD continues.
describe('tire fund tie with TOTAL TIRES LTD', () => {
  const withLtd = (w: ReturnType<typeof week>, ltd: number | null) => ({ ...w, statement: { ...w.statement, ltd: ltd == null ? [] : [{ label: 'TOTAL TIRES', ltd }] } });

  test('January 2027: YTD restarted (90.37), balance carried, LTD continues: the fund shows', () => {
    // 4,496.90 carried + 90.37 this week = 4,587.27 = LTD; YTD is only 90.37.
    const jan = withLtd(week('j', '2027-01-08', { bond: 1470, tire: 4496.9, tireWeek: 90.37, tiresYtd: -90.37 }), -4587.27);
    expect(tireEndOf(jan)).toBe(4587.27);
    expect(primeHeldFunds([jan], 't', { startIso: '2027-01-01', endIso: '2027-01-31' }).tire).toEqual({ balance: 4587.27, added: 90.37, asOf: '2027-01-08' });
  });
  test('an LTD that does not match shows "—" (even when YTD happens to match)', () => {
    expect(tireEndOf(withLtd(W1023, -4496.91))).toBeNull();
    // LTD stored but no TOTAL TIRES row in it: "—" (never a fallback to YTD).
    expect(tireEndOf(withLtd(W1023, null))).toBeNull();
  });
  test('the two real weeks: unchanged with no LTD stored (YTD tie) and with the printed LTD', () => {
    expect([tireEndOf(W1023), tireEndOf(W0717)]).toEqual([4496.9, 2588.04]);
    expect([tireEndOf(withLtd(W1023, -4496.9)), tireEndOf(withLtd(W0717, -2588.04))]).toEqual([4496.9, 2588.04]);
  });
  test('a week saved without LTD in a later year: YTD restarted, no tie: "—"', () => {
    expect(tireEndOf(week('k', '2027-01-08', { bond: 1470, tire: 4496.9, tireWeek: 90.37, tiresYtd: -90.37 }))).toBeNull();
  });
});

describe('statementLtdRows (stored at save)', () => {
  const ext = (carrier: string) =>
    ({
      docType: 'settlement',
      settlement: {
        carrier,
        operating: {
          totalLines: [
            { label: 'TOTAL TIRES', amount: -90.37, weeks: -90.37, ytd: -4496.9, ltd: -4496.9 },
            { label: 'TOTAL REVENUE', amount: 4766.27, weeks: 4766.27, ytd: 150000, ltd: null },
          ],
          recapLines: [{ label: 'WEEKS IN SERVICE', weeks: null, ytd: null, ltd: 41 }],
        },
      },
    }) as any;
  test('every TOTAL/recap row with an LTD cell, Prime only', () => {
    expect(statementLtdRows(ext('PRIME INC.'))).toEqual([
      { label: 'TOTAL TIRES', ltd: -4496.9 },
      { label: 'WEEKS IN SERVICE', ltd: 41 },
    ]);
    expect(statementLtdRows(ext('ACME TRUCKING'))).toEqual([]);
  });
});

// PRIOR TIRE IS NOT THE OWNER'S MONEY (owner decision 2026-12-07): the lease
// start set-up (1,002.67, charged and refunded the first week) is kept in the
// stored rows but never shown and never inside the bond or the tire fund.
test('the prior tire fund is in neither total: same values with it, without it, or changed', () => {
  const withoutPrior = (w: typeof W1023) => ({ ...w, statement: { ...w.statement, funds: { ...w.statement.funds, accounts: w.statement.funds.accounts.filter((a: { account: string }) => a.account !== 'PRIOR TIRE') } } });
  const priorChanged = (w: typeof W1023) => ({ ...w, statement: { ...w.statement, funds: { ...w.statement.funds, accounts: w.statement.funds.accounts.map((a: { account: string }) => (a.account === 'PRIOR TIRE' ? acct('PRIOR TIRE', 99999.99, 5) : a)) } } });
  const expected = { bond: { balance: 1435, added: 35, asOf: '2026-10-23' }, tire: { balance: 4496.9, added: 90.37, asOf: '2026-10-23' }, weeks: 1 };
  const win = { startIso: '2026-10-17', endIso: '2026-10-23' };
  // The stored 10/23 row still carries PRIOR TIRE 1,002.67.
  expect(W1023.statement.funds.accounts).toContainEqual(acct('PRIOR TIRE', 1002.67));
  for (const w of [W1023, withoutPrior(W1023), priorChanged(W1023)]) expect(primeHeldFunds([w], 't', win)).toEqual(expected);
  expect(Object.keys(primeHeldFunds([W1023], 't', win))).toEqual(['bond', 'tire', 'weeks']);
});
