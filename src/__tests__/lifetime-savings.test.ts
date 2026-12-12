import { describe, expect, it } from 'vitest';
import { estimate, lifetimeSavingsAtTodaysPricesEur } from '@/lib/estimate';

// Stage 1 (12 Dec 2026): the "over 25 years" line on the result is labelled
// "at today's prices", so it must never carry the engine's 3% a year price
// rise. It is the first-year saving with only panel ageing applied.
describe('lifetimeSavingsAtTodaysPricesEur', () => {
  it('is less than 25 flat years and more than 20 (0.5% a year ageing only)', () => {
    const v = lifetimeSavingsAtTodaysPricesEur(1000, 25);
    expect(v).toBeLessThan(25000);
    expect(v).toBeGreaterThan(23000);
  });

  it('never exceeds the engine figure that assumes rising prices', () => {
    const e = estimate({ annualUsageKwh: 4200, systemSizeKwp: 4 });
    expect(lifetimeSavingsAtTodaysPricesEur(e.totalAnnualBenefitEur, 25)).toBeLessThanOrEqual(e.total25yrSavingsEur);
  });

  it('rounds to the nearest hundred', () => {
    expect(lifetimeSavingsAtTodaysPricesEur(1234, 25) % 100).toBe(0);
  });
});
