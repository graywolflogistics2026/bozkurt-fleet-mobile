// PER DIEM ON HOME (owner decision 2026-12-06, every account, display
// only). The period's days come from computeKpis() (per-settlement
// per_diem_days); the amount is the existing calcPerDiemDeduction() with
// tax_year_data's rate, unchanged. Hidden when the days are 0 or unknown.
// The amount is null (shown "—") while the tax year row is not loaded.
import { calcPerDiemDeduction } from '@/src/tax/perDiem';
import type { TaxYearData } from '@/src/types/db';

export type HomePerDiem = { days: number; amount: number | null };

export function homePerDiemOf(days: number | null | undefined, rate: TaxYearData['per_diem'] | null | undefined): HomePerDiem | null {
  if (days == null || !(days > 0)) return null;
  return { days, amount: rate ? calcPerDiemDeduction(days, rate) : null };
}
