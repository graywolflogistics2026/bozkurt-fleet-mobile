// PRIME HELD FUNDS ON HOME (owner decision 2026-12-06, DISPLAY ONLY).
// Reads the accounts-page rows stored as read (settlements.statement.funds
// .accounts, stage 5c-1, Prime only). No profit, net, deposit, owed,
// bridge, escrow card or tax figure reads this module.
//
// Meaning, from the printed pages (owner, 2026-12-06):
// - Bond / emergency fund: the "paid" balance already INCLUDES this week's
//   accrual. Added in a period = the week's ACCRUAL PERFORMANCE BOND line.
// - CURRENT TIRE (the operator's refundable tire fund): "balance" is the
//   balance printed BEFORE this week's settlement; end of week = balance +
//   this week. Shown ONLY when that ties to the statement's TOTAL TIRES LTD
//   to the cent (the fund carries over the year end; YTD restarts), else
//   "—". Weeks saved before the LTD cell was stored (2026-12-06) tie to
//   TOTAL TIRES YTD instead: that only holds while this year's accruals are
//   the whole fund (the lease's first calendar year), so a later year shows
//   "—" until the week is imported again. Added in a period = the weekly
//   "this week".
// - PRIOR TIRE: carried over with the truck (ownership to confirm), its own
//   line, never added into the tire fund.
// - EXCESS MILE is an accrued cost, never a held fund: not shown.
// funds.balanceSheet is not used (the reader does not return those rows).
//
// Balances are balances (the LAST imported week inside the period, "as of"
// its week ending); additions are sums over the imported weeks.
import { isPrimeCarrier } from '@/src/import/primeOperatingStatement';
import { normalizeStatementLabel } from '@/src/import/primeStatementLines';
import type { SettlementStatement } from '@/src/import/settlementStatement';
import type { Extraction } from '@/src/import/types';
import { numOrNull } from '@/src/lib/number';
import { heldAccountKey } from '@/src/stats/heldByCarrier';

export type HeldFundsSettlement = {
  id: string;
  truck_id: string | null;
  week_ending: string;
  carrier: string | null;
  statement?: SettlementStatement | null;
};

export type FundFigure = { balance: number | null; added: number | null; asOf: string | null };
export type PrimeHeldFunds = {
  bond: FundFigure;
  tire: FundFigure;
  priorTire: { balance: number | null; asOf: string | null };
  // Imported weeks with stored funds inside the period.
  weeks: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const cents = (n: number) => Math.round(n * 100);

type Account = { account: string; priorBalance: number | null; thisWeek: number | null; balance: number | null };
const accountsOf = (s: HeldFundsSettlement): Account[] => (s.statement?.funds?.accounts ?? []) as Account[];
const find = (s: HeldFundsSettlement, re: RegExp) => accountsOf(s).find((a) => re.test(normalizeStatementLabel(a.account)));

const BOND = /\bPERF|\bBOND\b|\bEMER|\bEMGCY\b|\bESCROW\b/;
const CURRENT_TIRE = /\bCURRENT TIRE\b|\bCUR TIRE\b/;
const PRIOR_TIRE = /\bPRIOR TIRE\b/;

const hasFunds = (s: HeldFundsSettlement) => isPrimeCarrier(s.carrier) && accountsOf(s).length > 0;
const inScope = (s: HeldFundsSettlement, truckScope: string | null) => truckScope == null || s.truck_id === truckScope || s.truck_id == null;

// Shown on Home only for a Prime account that has stored funds.
export function hasPrimeHeldFunds(settlements: HeldFundsSettlement[], truckScope: string | null): boolean {
  return settlements.some((s) => inScope(s, truckScope) && hasFunds(s));
}

// The week's bond accrual: the statement's ACCRUAL PERFORMANCE BOND line,
// else the account row's "this week". Null when neither was read.
export function bondAddedOf(s: HeldFundsSettlement): number | null {
  const line = (s.statement?.prime?.lines ?? []).find((l) => normalizeStatementLabel(l.label) === 'ACCRUAL PERFORMANCE BOND');
  if (line) return r2(Math.abs(line.amount));
  const tw = find(s, BOND)?.thisWeek;
  return tw == null ? null : r2(Math.abs(tw));
}

// End-of-week tire fund, only when it ties to TOTAL TIRES LTD (else, for a
// week saved without LTD, YTD) to the cent.
export function tireEndOf(s: HeldFundsSettlement): number | null {
  const row = find(s, CURRENT_TIRE);
  if (row?.balance == null || row.thisWeek == null) return null;
  const end = r2(row.balance + row.thisWeek);
  const ltdRows = s.statement?.ltd;
  const tie =
    ltdRows != null
      ? ltdRows.find((l) => normalizeStatementLabel(l.label) === 'TOTAL TIRES')?.ltd
      : (s.statement?.ytd ?? []).find((y) => normalizeStatementLabel(y.label) === 'TOTAL TIRES')?.ytd;
  if (tie == null || cents(Math.abs(tie)) !== cents(end)) return null;
  return end;
}

// The LTD cell of each TOTAL and recap row as read (Prime only), stored at
// save. Same rows and order as statementYtdRows() (ytdContinuity.ts).
export function statementLtdRows(extraction: Extraction | null | undefined): { label: string; ltd: number }[] {
  const s = extraction?.settlement;
  if (!s || !isPrimeCarrier(s.carrier)) return [];
  const op = s.operating;
  const out: { label: string; ltd: number }[] = [];
  const seen = new Set<string>();
  for (const list of [op?.totalLines, op?.recapLines]) {
    for (const l of list ?? []) {
      const label = normalizeStatementLabel(l?.label ?? '');
      const ltd = numOrNull(l?.ltd);
      if (!label || ltd == null || seen.has(label)) continue;
      seen.add(label);
      out.push({ label, ltd: r2(ltd) });
    }
  }
  return out;
}

export function primeHeldFunds(
  settlements: HeldFundsSettlement[],
  truckScope: string | null,
  window: { startIso?: string | null; endIso?: string | null } | null
): PrimeHeldFunds {
  const start = window?.startIso ?? null;
  const end = window?.endIso ?? null;
  const inPeriod = settlements
    .filter((s) => inScope(s, truckScope) && hasFunds(s) && (!start || s.week_ending >= start) && (!end || s.week_ending <= end))
    .sort((a, b) => b.week_ending.localeCompare(a.week_ending));
  // Same account rule as heldByCarrier(): a week saved without a truck
  // belongs to the one account of the same carrier when there is exactly one.
  const keys = new Set(inPeriod.map(heldAccountKey));
  const accountOf = (s: HeldFundsSettlement) => {
    const key = heldAccountKey(s);
    if (!key.endsWith('|truck:none')) return key;
    const carrier = key.split('|')[0];
    const others = [...keys].filter((k) => k !== key && k.startsWith(`${carrier}|`));
    return others.length === 1 ? others[0] : key;
  };
  // One statement per account and week (the same week saved twice counts once).
  const seen = new Set<string>();
  const rows = inPeriod.filter((s) => {
    const key = `${accountOf(s)}|${s.week_ending}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const empty: PrimeHeldFunds = {
    bond: { balance: null, added: null, asOf: null },
    tire: { balance: null, added: null, asOf: null },
    priorTire: { balance: null, asOf: null },
    weeks: 0,
  };
  if (rows.length === 0) return empty;

  const byAccount = new Map<string, HeldFundsSettlement[]>();
  for (const s of rows) byAccount.set(accountOf(s), [...(byAccount.get(accountOf(s)) ?? []), s]);
  const latestOf = [...byAccount.values()].map((list) => list[0]);
  const asOf = latestOf.map((s) => s.week_ending).sort().at(-1) ?? null;

  // A sum that is null as soon as one part is null ("—", never a partial).
  const sumAll = (values: (number | null)[]): number | null => (values.some((v) => v == null) ? null : r2(values.reduce<number>((a, v) => a + (v as number), 0)));

  const bondBalances = latestOf.map((s) => find(s, BOND)?.balance ?? null);
  const priorBalances = latestOf.map((s) => find(s, PRIOR_TIRE)?.balance ?? null).filter((v): v is number => v != null);
  return {
    bond: { balance: sumAll(bondBalances), added: sumAll(rows.map(bondAddedOf)), asOf },
    tire: {
      balance: sumAll(latestOf.map(tireEndOf)),
      // A week whose tie fails makes the period's additions "—" too.
      added: rows.some((s) => tireEndOf(s) == null) ? null : sumAll(rows.map((s) => find(s, CURRENT_TIRE)?.thisWeek ?? null)),
      asOf,
    },
    priorTire: { balance: priorBalances.length > 0 ? r2(priorBalances.reduce((a, v) => a + v, 0)) : null, asOf: priorBalances.length > 0 ? asOf : null },
    weeks: rows.length,
  };
}
