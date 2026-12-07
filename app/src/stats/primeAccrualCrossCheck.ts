import { isPrimeCarrier } from '@/src/import/primeOperatingStatement';
import { normalizeStatementLabel } from '@/src/import/primeStatementLines';
import { primeExcessMileTireOf } from '@/src/import/primeExcessMileTire';
import type { Extraction } from '@/src/import/types';

// PRIME LEASE ACCRUALS IN THE LINE-VS-STATEMENT CROSS-CHECK (owner
// 2026-12-06, stage 5c; docs/decisions/prime-held-funds-proposal.md). The
// statement counts ACCRUAL & REIMB FOR TIRE EXP (an expense) and ACCRUAL
// EXCESS MILEAGE (an offset). Neither has a settlement line row: the
// settlement carries their net as EXCESS MILE/TIRE AMOUNT, between GROSS
// AMOUNT DUE UNIT and NET AMOUNT DUE UNIT. So the cross-check (kpi.ts)
// flagged every lease week with a printed amount.
//
// The accruals' net, as the statement ledger counts it, goes on the line
// side ONLY when the settlement proves it: its magnitude equals the
// settlement's EXCESS MILE/TIRE AMOUNT to the cent, in the opposite
// direction (an expense net is withheld, printed "-"; an offset net is
// paid). Anything else adds 0, so a genuine difference still shows with
// its amount. Never the printed amount on its own. Cross-check only: no
// profit, deposit, bridge or statement-route figure reads this. Prime only.
// App-only module (not in the reader bundle).

const ACCRUAL_LABELS = new Set(['ACCRUAL & REIMB FOR TIRE EXP', 'ACCRUAL EXCESS MILEAGE'].map(normalizeStatementLabel));
const cents = (n: number) => Math.round(n * 100);
const r2 = (n: number) => Math.round(n * 100) / 100;

type StoredPrinted = {
  excessMileTire?: number | null;
  netDue?: number | null;
  grossRevenue?: number | null;
  reimbursements?: number | null;
  totalDeductions?: number | null;
  wages?: number;
};
type StoredStatement = { prime?: unknown; printed?: StoredPrinted | null } | null | undefined;

// At save: the printed amount (accounts page, else recap), for
// statement.printed.excessMileTire. null when not printed, when the two
// places disagree, or for any other carrier.
export function printedExcessMileTireToStore(extraction: Extraction): number | null {
  const xs = primeExcessMileTireOf(extraction.settlement);
  if (!xs || xs.conflict) return null;
  return xs.accounts ?? xs.recap;
}

// The settlement's EXCESS MILE/TIRE AMOUNT for a saved week: as printed
// (stored from 2026-12-06), else, for a week saved before it was stored,
// from the stored printed figures: NET AMOUNT DUE UNIT − (TOTAL REV + TOTAL
// REIMBURSED − TOTAL DEDUCTIONS − WAGES). null when net due, revenue or
// deductions are not stored.
export function storedExcessMileTireOf(statement: StoredStatement): number | null {
  const p = statement?.printed;
  if (!p) return null;
  if (typeof p.excessMileTire === 'number') return p.excessMileTire;
  if (p.netDue == null || p.grossRevenue == null || p.totalDeductions == null) return null;
  return r2(p.netDue - (p.grossRevenue + (p.reimbursements ?? 0) - p.totalDeductions - (p.wages ?? 0)));
}

export function primeProvenAccrualNet(
  settlement: { carrier?: string | null; statement?: StoredStatement },
  ledger: { label: string; contribution: number }[],
): number {
  const st = settlement.statement;
  // statement.prime is only built for a Prime statement; a carrier on the
  // row that is not Prime never gets the term either.
  if (!st?.prime) return 0;
  if (settlement.carrier != null && !isPrimeCarrier(settlement.carrier)) return 0;
  const rows = ledger.filter((e) => ACCRUAL_LABELS.has(normalizeStatementLabel(e.label ?? '')));
  if (rows.length === 0) return 0;
  const net = r2(rows.reduce((sum, e) => sum + e.contribution, 0));
  const printed = storedExcessMileTireOf(st);
  if (printed == null || net === 0) return 0;
  return cents(Math.abs(net)) === cents(Math.abs(printed)) && Math.sign(net) === -Math.sign(printed) ? net : 0;
}
