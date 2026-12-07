// PER DIEM ON HOME (owner decision 2026-12-06): every account with per diem
// days in the period; the same calcPerDiemDeduction(), unchanged.
import { homePerDiemOf } from '@/src/stats/homePerDiem';
import { calcPerDiemDeduction } from '@/src/tax/perDiem';

const RATE = { daily_rate: 64, deductible_pct: 100 };

test('shown with days > 0; the amount is calcPerDiemDeduction() of the same days', () => {
  for (const days of [7, 21, 77, 119]) expect(homePerDiemOf(days, RATE)).toEqual({ days, amount: calcPerDiemDeduction(days, RATE) });
  expect(homePerDiemOf(7, RATE)?.amount).toBe(448);
  expect(homePerDiemOf(10, { daily_rate: 64, deductible_pct: 50 })?.amount).toBe(320);
});

test('hidden when the days are 0 or unknown', () => {
  expect(homePerDiemOf(0, RATE)).toBeNull();
  expect(homePerDiemOf(null, RATE)).toBeNull();
  expect(homePerDiemOf(undefined, RATE)).toBeNull();
});

test('no tax year row yet: days shown, amount unknown (—)', () => {
  expect(homePerDiemOf(7, null)).toEqual({ days: 7, amount: null });
});
