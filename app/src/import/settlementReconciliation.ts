import type { Extraction } from './types';
import { parseAmount, printedTotal, sumAmounts } from './amount';
import { resolveFuelRows } from '@/src/stats/trueProfit';
import { primeExcessMileTireOf } from './primeExcessMileTire';
import { primeZeroRevenueSettlement } from './primeZeroRevenue';
import { printedBalanceForwardOf, printedDepositOf, printedInterestNetOf, settlementWagesOf } from './settlementStatement';
export { settlementWagesOf };

// SETTLEMENT RECONCILIATION HARD GUARD (owner decision 2026-08-03,
// device evidence: an 11-page settlement's continuation import correctly
// captured revenue/loads/escrow but showed Net Pay $0.00 and Deductions
// $0.00 while the AI's OWN summary text said "Total deductions from
// truck: $4,637.15" — i.e. gross income with zero recorded expenses).
// The import screen BLOCKS Save whenever this fails; a half-settlement
// looks complete and won't get a second look.
//
// GOLDEN SETTLEMENT PASS (owner decision 2026-10-13, every carrier) —
// widened from one total to every total a statement prints, so a dropped
// page line, a lost minus sign or the wrong revenue column is caught at
// import instead of reaching profit:
//   - deduction lines (plus fuel-list rows no deduction line already
//     covers — the same per-row rule the profit engine uses) = printed
//     total deductions;
//   - revenue lines = printed gross revenue;
//   - reimbursement lines = printed total reimbursements;
//   - gross + reimbursements − total deductions = printed net due.
// A check runs ONLY on totals the statement actually prints: a missing
// total skips that check — null never fails a check and is never guessed.
// Save stays blocked on a mismatch, with a "Save anyway, flagged
// needs-review" escape (app/(tabs)/import/index.tsx) so a real statement
// with an odd layout can never trap the user.
export type ReconciliationIssue =
  | { type: 'deductionsMismatch'; stated: number; summed: number }
  | { type: 'revenueLinesMismatch'; stated: number; summed: number }
  | { type: 'reimbursementLinesMismatch'; stated: number; summed: number }
  | { type: 'netDueMismatch'; stated: number; computed: number }
  // BANK DEPOSIT IS READ, NEVER COMPUTED (owner decision 2026-10-13): the
  // printed deposit is checked, never replaced — net due + prior week
  // balance forward + interest must equal it within $1.
  | { type: 'depositMismatch'; stated: number; computed: number }
  | { type: 'zeroNetNonzeroGross'; grossRevenue: number }
  // WAGE IDENTITY (round 2 item G): wage lines vs TOTAL WAGE EXPENSE, and
  // the two printed wage subtotals vs the identity.
  | { type: 'wageLinesMismatch'; stated: number; summed: number }
  | { type: 'wageIdentityMismatch'; check: 'subtotalPriorWage' | 'deductionsFromSettlements'; stated: number; computed: number }
  // STAGE 5a (Prime only): EXCESS MILE/TIRE AMOUNT (accounts page) and NET
  // XS MI/TIRE/MI INC (recap) were both read and disagree.
  | { type: 'excessMileTireMismatch'; stated: number; computed: number };

export type ReconciliationResult = { ok: boolean; issues: ReconciliationIssue[] };

// Dollar tolerance — allows for benign cent-level rounding in the AI's own
// arithmetic, never enough to mask a genuinely missing line item (a truly
// missing item is almost always tens or hundreds of dollars).
const TOLERANCE = 1.0;

const differs = (a: number, b: number) => Math.abs(a - b) > TOLERANCE;

// Deduction lines plus every fuel-list row no deduction line already
// covers (trueProfit.ts resolveFuelRows(), same per-row match the profit
// engine applies after save) — a statement whose fuel the extraction put
// only in the fuel list still adds up.
export function summedSettlementDeductions(s: NonNullable<Extraction['settlement']>): number {
  const KEY = 'this-settlement';
  const lines = (s.deductions ?? []).map((d) => ({
    amount: Number.isFinite(parseAmount(d.amount)) ? parseAmount(d.amount) : 0,
    description: d.desc ?? null,
    category: d.category ?? null,
    tax_deductible: false,
    settlement_id: KEY,
  }));
  const fuelRows = [
    ...(s.tractorFuel ?? []).map((f) => ({ f, fuel_type: 'tractor' })),
    ...(s.reeferFuel ?? []).map((f) => ({ f, fuel_type: 'reefer' })),
  ].map(({ f, fuel_type }) => ({
    amount: Number.isFinite(parseAmount(f.amount)) ? parseAmount(f.amount) : 0,
    discount: Number.isFinite(parseAmount(f.discount)) ? parseAmount(f.discount) : 0,
    settlement_id: KEY,
    fuel_type,
    purchase_date: null,
  }));
  const fuelNotOnLines = resolveFuelRows(fuelRows, lines).counted.reduce((sum, r) => sum + r.cost, 0);
  return lines.reduce((sum, d) => sum + d.amount, 0) + fuelNotOnLines;
}

export function checkSettlementReconciliation(extraction: Extraction | null | undefined): ReconciliationResult {
  if (!extraction || extraction.docType !== 'settlement' || !extraction.settlement) {
    return { ok: true, issues: [] };
  }
  const s = extraction.settlement;
  const issues: ReconciliationIssue[] = [];

  // Stage 5b R1: a Prime zero-revenue week (TOTAL REV and the recap revenue
  // both printed .00, no revenue value anywhere) runs the identities with 0.
  const gross = printedTotal(s.grossRevenue) ?? (primeZeroRevenueSettlement(s) ? 0 : null);
  const statedDeductions = printedTotal(s.totalDeductions);
  const statedReimbursements = printedTotal(s.reimbursements);
  const netDue = printedTotal(s.netPay);

  if (statedDeductions != null) {
    const summed = summedSettlementDeductions(s);
    if (differs(statedDeductions, summed)) issues.push({ type: 'deductionsMismatch', stated: statedDeductions, summed });
  }

  if (gross != null && (s.revenueItems ?? []).length > 0) {
    const summed = sumAmounts(s.revenueItems, (r) => r.amount);
    if (differs(gross, summed)) issues.push({ type: 'revenueLinesMismatch', stated: gross, summed });
  }

  if (statedReimbursements != null) {
    const summed = sumAmounts(s.reimbursementItems, (r) => r.amount);
    if (differs(statedReimbursements, summed)) {
      issues.push({ type: 'reimbursementLinesMismatch', stated: statedReimbursements, summed });
    }
  }

  // Net due: needs printed gross, total deductions and net. Reimbursements
  // are the printed total, else the reimbursement lines themselves, else 0
  // when the statement has none at all.
  // STAGE 5a (owner 2026-12-06, Prime lease weeks): + the printed EXCESS
  // MILE/TIRE AMOUNT, signed as printed (primeExcessMileTire.ts); 0 when not
  // printed or for any other carrier, so those weeks are unchanged. Two
  // printed places that disagree fail named; the net due is then not
  // checked on either figure (never a guess).
  const xs = primeExcessMileTireOf(s);
  if (xs?.conflict) issues.push({ type: 'excessMileTireMismatch', stated: xs.accounts ?? xs.amount, computed: xs.recap ?? xs.amount });
  if (gross != null && statedDeductions != null && netDue != null && !xs?.conflict) {
    const reimbursements = statedReimbursements ?? sumAmounts(s.reimbursementItems, (r) => r.amount);
    const computed = gross + reimbursements - statedDeductions - settlementWagesOf(s) + (xs?.amount ?? 0);
    if (differs(netDue, computed)) issues.push({ type: 'netDueMismatch', stated: netDue, computed });
  }

  // WAGE IDENTITY (round 2 item G). Each check only on totals printed.
  const statedWages = printedTotal(s.totalWageExpense);
  if (statedWages != null && (s.wageItems ?? []).length > 0) {
    const summed = sumAmounts(s.wageItems, (w) => w.amount);
    if (differs(statedWages, summed)) issues.push({ type: 'wageLinesMismatch', stated: statedWages, summed });
  }
  const subtotal = printedTotal(s.subtotalPriorWage);
  if (subtotal != null && gross != null && statedDeductions != null) {
    const computed = gross + (statedReimbursements ?? sumAmounts(s.reimbursementItems, (r) => r.amount)) - statedDeductions;
    if (differs(subtotal, computed)) issues.push({ type: 'wageIdentityMismatch', check: 'subtotalPriorWage', stated: subtotal, computed });
  }
  const recap = printedTotal(s.totalDeductionsFromSettlements);
  if (recap != null && statedDeductions != null) {
    const computed = statedDeductions + settlementWagesOf(s);
    if (differs(recap, computed)) issues.push({ type: 'wageIdentityMismatch', check: 'deductionsFromSettlements', stated: recap, computed });
  }

  // BALANCE FORWARD (owner decision 2026-10-17): net due + PRIOR WEEK
  // BALANCE FORWARD (signed, −1,202.92 when the owner owed Prime) + every
  // interest line (income +0.37, INTEREST EXPENSE ON OVER DRAW −0.59)
  // = the printed deposit. 8/14: 4,276.08 − 1,202.92 − 0.59 = 3,072.57.
  const { deposit, depositSource } = printedDepositOf(extraction);
  if (deposit != null && depositSource !== 'net_due' && netDue != null) {
    const computed = netDue + printedBalanceForwardOf(extraction) + printedInterestNetOf(extraction);
    if (differs(deposit, computed)) issues.push({ type: 'depositMismatch', stated: deposit, computed });
  }

  // A real settlement's net pay is essentially never EXACTLY $0.00 while
  // gross revenue is genuinely nonzero — that exact zero alongside nonzero
  // gross is the signature of a missing/never-reached net-pay figure.
  const grossRevenue = Number.isFinite(parseAmount(s.grossRevenue)) ? parseAmount(s.grossRevenue) : 0;
  if (grossRevenue !== 0 && netDue == null) {
    issues.push({ type: 'zeroNetNonzeroGross', grossRevenue });
  }

  return { ok: issues.length === 0, issues };
}

// "Save anyway, flagged needs-review" (owner decision 2026-10-13): the
// extraction is saved as-is but marked low-confidence — the existing
// needs-review signal (src/import/needsReview.ts, CLAUDE.md invariant #14)
// — with the failed checks kept in parsed_json for the audit trail.
export function flagReconciliationOverride(extraction: Extraction, issues: unknown[]): Extraction {
  return { ...extraction, confidence: 'low', reconciliationOverride: issues };
}
