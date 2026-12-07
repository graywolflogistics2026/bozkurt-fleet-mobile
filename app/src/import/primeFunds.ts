import type { Extraction } from './types';
import { isPrimeCarrier } from './primeOperatingStatement';
import { normalizeStatementLabel } from './primeStatementLines';

// PRIME FUND ROWS (stage 5c-1, owner 2026-12-06). Stored in
// settlements.statement (jsonb, no column) as READ, for a later decision on
// held funds (docs/decisions/prime-held-funds-proposal.md). INFORMATIONAL:
// no number, check, profit, escrow card or tax figure reads them.
//   - balanceSheet: the balance sheet's fund rows (after TOTAL STATEMENT),
//     each with its WEEKS / YTD / LTD columns as printed.
//   - accounts: every account row of the accounts page, in the reader's
//     shape (account, prior balance, this week, balance). The reader has no
//     place for the page's per-fund COLUMNS (EXCESS MILE / CURRENT TIRE /
//     PRIOR TIRE), its MILES row or its EXCESS MILEAGE COMPUTATION row: what
//     is not read is not stored (no prompt change in this stage).
// Prime only; null for every other carrier and when nothing was read.
export type PrimeFundRow = { label: string; weeks: number | null; ytd: number | null; ltd: number | null };
export type PrimeAccountRow = { account: string; priorBalance: number | null; thisWeek: number | null; balance: number | null };
export type PrimeFunds = { balanceSheet: PrimeFundRow[]; accounts: PrimeAccountRow[] };

const BALANCE_SHEET_FUND = [/^PERF BD EMGCY FD$/, /^CASH FUND FOR EXCESS MILE/, /^CASH FUND FOR TIRES$/, /^TOTAL ASSETS NP$/];
const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function primeFundsOf(extraction: Extraction | null | undefined): PrimeFunds | null {
  const s = extraction?.settlement;
  if (!s || !isPrimeCarrier(s.carrier)) return null;
  const op = s.operating ?? {};
  // TOTAL ASSETS NP is a TOTAL row to the reader (in totalLines when its
  // WEEKS cell is printed); the other fund rows are info rows (recapLines).
  const seen = new Set<string>();
  const balanceSheet = [...(op.recapLines ?? []), ...(op.totalLines ?? [])]
    .filter((r) => {
      const key = normalizeStatementLabel(r.label ?? '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .filter((r) => BALANCE_SHEET_FUND.some((re) => re.test(normalizeStatementLabel(r.label ?? ''))))
    .map((r) => ({ label: (r.label ?? '').trim(), weeks: n((r as { weeks?: unknown }).weeks), ytd: n(r.ytd), ltd: n(r.ltd) }));
  const accounts = (op.accountRows ?? []).map((a) => ({ account: a.account, priorBalance: n(a.priorBalance), thisWeek: n(a.thisWeek), balance: n(a.balance) }));
  if (balanceSheet.length === 0 && accounts.length === 0) return null;
  return { balanceSheet, accounts };
}
