import type { Extraction } from './types';
import { isPrimeCarrier } from './primeOperatingStatement';
import { normalizeStatementLabel } from './primeStatementLines';
import { numOrNull } from '@/src/lib/number';

// PRIME EXCESS MILE / TIRE AMOUNT (stage 5a, owner 2026-12-06; lease
// program weeks, docs/decisions/prime-held-funds-proposal.md). A Prime
// lease account prints, on the ACCOUNTS page:
//   GROSS AMOUNT DUE UNIT  (= TOTAL REV + TOTAL REIMBURSED
//                             − TOTAL DEDUCTIONS FROM TRUCK − TOTAL WAGE EXPENSE)
//   EXCESS MILE/TIRE AMOUNT      74.02-
//   NET AMOUNT DUE UNIT     (= GROSS AMOUNT DUE UNIT + EXCESS MILE/TIRE AMOUNT)
// and the same amount again in the RECAP as "NET XS MI/TIRE/MI INC".
// The reader copies both as labeled summary rows
// (settlement.settlementTotalLines); this module only finds them by label.
// Signed as printed ("74.02-" = −74.02); never a guessed sign or amount.
// Prime only (carrier isolation): any other carrier gets null.
const ACCOUNTS_LABEL = /^EXCESS MILE TIRE\b/;
const RECAP_LABEL = /^NET XS MI TIRE\b/;

export type PrimeExcessMileTire = {
  // The signed amount the net-due identity adds: the ACCOUNTS page figure,
  // else the RECAP figure, else 0 (not printed, or printed .00).
  amount: number;
  accounts: number | null;
  recap: number | null;
  // Two printed places that disagree (to the cent): never resolved by a
  // guess, the gate fails named (excessMileTireMismatch).
  conflict: boolean;
};

const cents = (n: number) => Math.round(n * 100);

function printedValues(rows: { label: string; amount: number | string }[], re: RegExp): number[] {
  return rows
    .filter((r) => re.test(normalizeStatementLabel(r.label ?? '')))
    .map((r) => numOrNull(r.amount))
    .filter((v): v is number => v != null);
}

export function primeExcessMileTireOf(s: NonNullable<Extraction['settlement']> | null | undefined): PrimeExcessMileTire | null {
  if (!s || !isPrimeCarrier(s.carrier)) return null;
  const rows = s.settlementTotalLines ?? [];
  const accountsAll = printedValues(rows, ACCOUNTS_LABEL);
  const recapAll = printedValues(rows, RECAP_LABEL);
  const all = [...accountsAll, ...recapAll];
  const conflict = all.some((v) => cents(v) !== cents(all[0]));
  const accounts = accountsAll[0] ?? null;
  const recap = recapAll[0] ?? null;
  return { amount: accounts ?? recap ?? 0, accounts, recap, conflict };
}
