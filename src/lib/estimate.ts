/**
 * THE savings engine. One formula, one set of constants, every surface.
 *
 * Before this file was consolidated there were three engines: this one, a
 * copy inside QuickSavingsCalculator, and a third with different constants in
 * the analyse-bill API. The same bill could produce three different answers.
 * Nothing may fork it again. If a number needs to change, change it here.
 *
 * ── What this engine is for ───────────────────────────────────────────────
 * It produces a CLOSE estimate, not a proposal. The consultant proposes.
 * Everything here is therefore deliberately conservative, and deliberately
 * PANELS ONLY:
 *
 *   - No battery in the cost, and no battery in the savings. A battery lifts
 *     self-consumption from roughly 40% to roughly 75%, and that difference
 *     is the consultant's to size, price and sell on the day. Quoting it here
 *     would spend their upside and commit us to a number we have not surveyed.
 *   - Every figure should be one the survey can meet or beat. An estimate the
 *     consultant has to walk backwards from is worse than no estimate.
 *   - 4 kWp is the domestic floor and the typical system. Smaller arrays are
 *     not a good investment in this market: the fixed costs hardly change
 *     while the generation and the grant both drop away. 4 kWp is also the
 *     exact point the SEAI grant reaches its full €1,800, so it is where a
 *     homeowner takes maximum grant and maximum saving. Nothing below it is
 *     sized, quoted or shown in a comparison.
 *
 * ── Evidence for each constant (checked 7 Sep 2026) ───────────────────────
 * Unit rate 35c/kWh   Electric Ireland's standard 24hr rate from 1 Jul 2026 is
 *                     38.04c incl VAT; the market sits at 35-38c. We take the
 *                     bottom of the band, so we never overstate a saving.
 * Standing charge     €250/yr. Electric Ireland is €250.77 incl VAT. Solar
 *                     never removes this, so it is stripped out before we
 *                     derive usage from a bill.
 * Export 18c/kWh      Our estimate rate (Cal's 13 Oct ruling, the platform's
 *                     estimate_rules). Each supplier sets its own Clean Export
 *                     Guarantee rate; the CRU sets no minimum above zero
 *                     (CRU202454, checked on cru.ie 2 Nov 2026).
 * Yield 950 kWh/kWp   PVGIS for a south-facing roof at 30 degrees in Dublin is
 *                     about 972 kWh/kWp/yr after standard 14% system losses;
 *                     the national average is about 884. 950 describes a good
 *                     roof without pretending every roof is one.
 * Self-consumption    30-50% for an Irish home with no battery (35-45% typical).
 *                     Modelled across that band by how well the array matches
 *                     the household's usage. NOT the 65-80% the old engines
 *                     used, which is a figure only a battery reaches.
 * SEAI grant          Tiered, not flat: €700/kWp for the first 2 kWp, then
 *                     €200/kWp to 4 kWp, capped at €1,800 (so €1,800 needs a
 *                     full 4 kWp; a 2.5 kWp system draws €1,500). All three
 *                     old engines applied a flat €1,800 to every size.
 * Grants (16 Oct 2026) Every grant is a dated schedule in solar-data.ts
 *                     (GRANT_SCHEDULES, read on seai.ie), and this file holds
 *                     the one function per grant. A battery of 5 kWh or more
 *                     adds a flat €600 (solar + battery max €2,400); the
 *                     estimate stays panels only, so it never prices that in.
 *                     The NDMG is dated: an enhanced table for applications
 *                     from 6 Oct 2026 to 6 Jul 2027 (verified). The table used
 *                     outside it is NOT verified on seai.ie: re-verify before
 *                     6 Jul 2027.
 *
 * Install pricing below is Solar Ireland's own commercial pricing, not an
 * external figure. It is the one block here Cal owns and should confirm.
 */
import { SOLAR_DATA, GRANT_SCHEDULES } from '@/lib/solar-data';

/** Market/regulatory inputs. Sourced above; change only with new evidence. */
export const ENERGY = {
  unitRateEur: 0.35,
  standingChargeAnnualEur: 250,
  // Our estimate rate (18c), the same figure the bill analyser and the
  // platform's estimate_rules use, so every calculator on the site agrees.
  exportRateEur: SOLAR_DATA.export.estimateRatePerKwh,
  generationPerKwp: SOLAR_DATA.system.generationPerKwp,
  panelDegradationPerYear: 0.005,
  energyPriceInflationPerYear: 0.03,
  /** kg CO2 per kWh displaced, EirGrid grid intensity. */
  co2PerKwh: 0.29,
  /** kg CO2 a mature tree absorbs per year. */
  co2PerTreePerYear: 22,
} as const;

/**
 * Solar Ireland's own install pricing. Not evidence, a commercial decision.
 *
 * Bigger systems price better per kWp, which a flat rate could not express:
 * the scaffolding, the design, the commissioning, the ESB paperwork and the
 * day's labour barely move between a 4 kWp and an 8 kWp roof, so almost all of
 * the extra cost is panels and mounting. A flat €1,600/kWp overpriced every
 * large system badly enough to lose the lead.
 *
 * Fitted to the two prices Cal confirmed:
 *   4 kWp panels only          €8,200
 *   8 kWp with a 10 kWh battery €15,900
 */
export const PRICING = {
  baseInstallEur: 1800,
  /** The first 4 kWp, the domestic floor. */
  firstTierPerKwpEur: 1600,
  /** Every kWp above the floor: mostly panels and mounting. */
  additionalPerKwpEur: 700,
  /** Battery: a fixed install cost plus capacity. */
  batteryBaseEur: 1500,
  batteryPerKwhEur: 340,
  panelWatts: 440,
} as const;

/** What a system costs to install, before the grant. */
export function installCostEur(systemSizeKwp: number, batteryKwh = 0): number {
  const firstTier = Math.min(systemSizeKwp, DOMESTIC_MIN_KWP) * PRICING.firstTierPerKwpEur;
  const above = Math.max(0, systemSizeKwp - DOMESTIC_MIN_KWP) * PRICING.additionalPerKwpEur;
  const battery = batteryKwh > 0 ? PRICING.batteryBaseEur + batteryKwh * PRICING.batteryPerKwhEur : 0;
  return Math.round(PRICING.baseInstallEur + firstTier + above + battery);
}

/**
 * The domestic floor. Below 4 kWp the economics stop making sense: the fixed
 * costs (scaffolding, design, commissioning, the ESB paperwork) barely move,
 * while the generation and the grant both fall away. 4 kWp is also exactly
 * where the SEAI grant tops out at its full €1,800, so it is the point where a
 * homeowner takes the most grant and the most saving for the same day's work.
 * We do not size, quote or compare anything smaller.
 */
export const DOMESTIC_MIN_KWP = 4;

/** Self-consumption band for a system with NO battery. */
const SELF_USE_MIN = 0.30;
const SELF_USE_MAX = 0.50;

/**
 * Share of a home's electricity used while the sun is up.
 *
 * This is the ceiling on what solar can offset without a battery, and it is
 * the thing that stops a light user from being credited with savings they
 * could never physically make. A 4 kWp array on a house that burns 1,300 kWh
 * a year, mostly in the evening, cannot have that power used at midday just
 * because the array is big enough to make it.
 *
 * A real bill overrides this with the actual day/night split.
 */
const DEFAULT_DAY_SHARE = 0.6;

export const HOME_TYPES = [
  { id: 'apartment', label: 'Apartment / Terrace', minKwp: DOMESTIC_MIN_KWP, maxKwp: 6 },
  { id: 'semi', label: 'Semi-Detached', minKwp: DOMESTIC_MIN_KWP, maxKwp: 8 },
  { id: 'detached', label: 'Detached', minKwp: DOMESTIC_MIN_KWP, maxKwp: 9.7 },
] as const;

/**
 * Share of a month's annual generation, Irish seasonal shape. Sums to exactly
 * 1.000 so the twelve months add up to the annual figure. (Until 13 Nov 2026
 * the shares summed to 0.98, so the monthly chart ran about 2% short of the
 * annual total; the annual figure, savings and payback were never affected.)
 */
export const MONTHLY_GENERATION_SHARE = [
  0.033, 0.048, 0.083, 0.111, 0.133, 0.136, 0.130, 0.112, 0.088, 0.060, 0.037, 0.029,
] as const;

export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * SEAI domestic solar PV grant, read from GRANT_SCHEDULES.solarPv.
 *
 * The scheme is tiered (€700/kWp for the first 2 kWp, then €200/kWp to 4 kWp,
 * pro rata), and it reaches its full €1,800 at exactly 4 kWp, which is our
 * domestic floor. So every system we quote draws the full grant, and the site
 * can say €1,800 without a caveat. The tiers below the floor are kept only so
 * the function stays truthful if it is ever called with a smaller size.
 */
export function seaiGrant(kwp: number): number {
  if (!(kwp > 0)) return 0;
  const s = GRANT_SCHEDULES.solarPv;
  let eur = 0;
  let from = 0;
  for (const t of s.tiers) {
    eur += Math.max(0, Math.min(kwp, t.uptoKwp) - from) * t.perKwpEur;
    from = t.uptoKwp;
  }
  return Math.min(Math.round(eur), s.maxEur);
}

/**
 * SEAI battery grant, read from GRANT_SCHEDULES.battery: a flat €600 for a
 * battery of 5 kWh or more, nothing below. It does not scale with the size.
 * The estimate never calls this (panels only); the packages do.
 */
export function batteryGrant(batteryKwh: number): number {
  const b = GRANT_SCHEDULES.battery;
  return batteryKwh >= b.minKwh ? b.flatEur : 0;
}

/** Everything SEAI pays a home: solar plus battery on one application, capped at €2,400. */
export function homeGrant(kwp: number, batteryKwh = 0): number {
  return Math.min(seaiGrant(kwp) + batteryGrant(batteryKwh), GRANT_SCHEDULES.battery.maxWithSolarEur);
}

/** VAT on a home battery: 0% fitted with panels in the same job, 23% fitted on its own. */
export function batteryVatRate(withPanels: boolean): number {
  const v = GRANT_SCHEDULES.battery.vatRate;
  return withPanels ? v.withPanels : v.batteryOnly;
}

/** The Irish calendar date (YYYY-MM-DD) of an instant: the day a grant table is read on. */
export function irishDate(at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Dublin', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * How much of what the panels make gets used in the house rather than
 * exported. No battery: a well-matched array reaches the top of the Irish
 * band, an oversized one falls to the bottom.
 */
export function selfConsumptionRatio(annualGenerationKwh: number, annualUsageKwh: number): number {
  if (annualUsageKwh <= 0) return SELF_USE_MIN;
  const cover = annualGenerationKwh / annualUsageKwh;
  // cover <= 0.3 of usage: nearly all of it is absorbed -> top of the band.
  // cover >= 1.2 of usage: a lot has nowhere to go -> bottom of the band.
  const t = clamp((cover - 0.3) / 0.9, 0, 1);
  return clamp(SELF_USE_MAX - (SELF_USE_MAX - SELF_USE_MIN) * t, SELF_USE_MIN, SELF_USE_MAX);
}

/** Annual kWh implied by a monthly bill, with the standing charge removed. */
export function usageFromMonthlyBill(monthlyBillEur: number): number {
  const annualBill = monthlyBillEur * 12;
  const energyOnly = Math.max(annualBill - ENERGY.standingChargeAnnualEur, 100);
  return Math.round(energyOnly / ENERGY.unitRateEur);
}

/** Size the array to the roof type and the household's actual usage. */
export function sizeSystemKwp(annualUsageKwh: number, homeId?: string): number {
  const home = HOME_TYPES.find((h) => h.id === homeId) || HOME_TYPES[1];
  // Aim to generate about 85% of annual usage, then clamp to what the roof takes.
  const ideal = (annualUsageKwh * 0.85) / ENERGY.generationPerKwp;
  const rounded = Math.round(ideal * 2) / 2;
  // Never below the domestic floor, whatever the usage says.
  return clamp(rounded, Math.max(home.minKwp, DOMESTIC_MIN_KWP), home.maxKwp);
}

export interface EstimateResult {
  annualBillEur: number;
  annualUsageKwh: number;
  systemSizeKwp: number;
  panels: number;
  annualGenerationKwh: number;
  selfConsumptionPct: number;
  selfConsumedKwh: number;
  exportedKwh: number;
  annualSavingFromSelfUseEur: number;
  annualExportEarningsEur: number;
  totalAnnualBenefitEur: number;
  annualBillAfterSolarEur: number;
  monthlyBillAfterSolarEur: number;
  monthlySavingsEur: number;
  billReductionPct: number;
  installCostEur: number;
  grantEur: number;
  costAfterGrantEur: number;
  paybackYears: number;
  total25yrSavingsEur: number;
  co2PerYearKg: number;
  treesEquivalent: number;
  monthlyGeneration: { month: string; generationKwh: number }[];
}

/**
 * The estimate. Panels only, conservative inputs, honest about what it is.
 * `unitRateEur` may be passed when a real bill has been read, so a customer's
 * own tariff is used instead of the market figure.
 */
export function estimate(input: {
  annualUsageKwh: number;
  homeId?: string;
  systemSizeKwp?: number;
  unitRateEur?: number;
  exportRateEur?: number;
  /** Real daytime usage from a bill's day/night split, when we have it. */
  dayUsageKwh?: number;
}): EstimateResult {
  const unitRate = input.unitRateEur && input.unitRateEur > 0 ? input.unitRateEur : ENERGY.unitRateEur;
  const exportRate = input.exportRateEur && input.exportRateEur > 0 ? input.exportRateEur : ENERGY.exportRateEur;
  const annualUsageKwh = Math.max(Math.round(input.annualUsageKwh), 0);

  const systemSizeKwp = input.systemSizeKwp ?? sizeSystemKwp(annualUsageKwh, input.homeId);
  const annualGenerationKwh = Math.round(systemSizeKwp * ENERGY.generationPerKwp);
  const panels = Math.round((systemSizeKwp * 1000) / PRICING.panelWatts);

  const ratio = selfConsumptionRatio(annualGenerationKwh, annualUsageKwh);
  // The hard ceiling: you cannot use solar you are not at home to use. Capping
  // on DAYTIME demand rather than total demand is what separates a light user
  // from a heavy one. Without it, a €60 and a €90 a month house came out with
  // exactly the same saving and the same payback, which was the giveaway that
  // the model was really just dividing the bill by itself.
  const daytimeUsageKwh = input.dayUsageKwh && input.dayUsageKwh > 0
    ? input.dayUsageKwh
    : annualUsageKwh * DEFAULT_DAY_SHARE;
  const selfConsumedKwh = Math.round(Math.min(annualGenerationKwh * ratio, daytimeUsageKwh));
  const exportedKwh = Math.max(0, annualGenerationKwh - selfConsumedKwh);

  const annualSavingFromSelfUseEur = Math.round(selfConsumedKwh * unitRate);
  const annualExportEarningsEur = Math.round(exportedKwh * exportRate);
  const totalAnnualBenefitEur = annualSavingFromSelfUseEur + annualExportEarningsEur;

  const annualBillEur = Math.round(annualUsageKwh * unitRate + ENERGY.standingChargeAnnualEur);
  const annualBillAfterSolarEur = Math.max(
    annualBillEur - totalAnnualBenefitEur,
    ENERGY.standingChargeAnnualEur,
  );
  const monthlySavingsEur = Math.round(((annualBillEur - annualBillAfterSolarEur) / 12) * 100) / 100;
  // Measure the reduction against what the bill actually falls to, not against
  // the total benefit. On a low-usage home a 4 kWp array can earn more than the
  // bill, which used to read as "100% off your bill". It never is: the standing
  // charge stays, and the surplus is export income on top rather than a
  // discount. Anything above that floor is stated as earnings, not reduction.
  const billReductionPct = annualBillEur > 0
    ? Math.round(((annualBillEur - annualBillAfterSolarEur) / annualBillEur) * 100)
    : 0;

  const installCost = installCostEur(systemSizeKwp);
  const grantEur = seaiGrant(systemSizeKwp);
  const costAfterGrantEur = Math.max(installCost - grantEur, 0);
  const paybackYears = totalAnnualBenefitEur > 0
    ? Math.round((costAfterGrantEur / totalAnnualBenefitEur) * 10) / 10
    : 0;

  // 25 years with panel degradation and energy price inflation. Export income
  // is held flat: the CEG rate is not guaranteed to rise.
  let total25yrSavingsEur = 0;
  let generation = annualGenerationKwh;
  let rate = unitRate;
  for (let year = 1; year <= 25; year += 1) {
    const selfUsed = Math.min(generation * ratio, daytimeUsageKwh);
    const exported = Math.max(0, generation - selfUsed);
    total25yrSavingsEur += selfUsed * rate + exported * exportRate;
    generation *= 1 - ENERGY.panelDegradationPerYear;
    rate *= 1 + ENERGY.energyPriceInflationPerYear;
  }

  const co2PerYearKg = Math.round(annualGenerationKwh * ENERGY.co2PerKwh);

  return {
    annualBillEur,
    annualUsageKwh,
    systemSizeKwp,
    panels,
    annualGenerationKwh,
    selfConsumptionPct: Math.round(ratio * 100),
    selfConsumedKwh,
    exportedKwh,
    annualSavingFromSelfUseEur,
    annualExportEarningsEur,
    totalAnnualBenefitEur,
    annualBillAfterSolarEur,
    monthlyBillAfterSolarEur: Math.round((annualBillAfterSolarEur / 12) * 100) / 100,
    monthlySavingsEur,
    billReductionPct,
    installCostEur: installCost,
    grantEur,
    costAfterGrantEur,
    paybackYears,
    total25yrSavingsEur: Math.round(total25yrSavingsEur),
    co2PerYearKg,
    treesEquivalent: Math.round(co2PerYearKg / ENERGY.co2PerTreePerYear),
    monthlyGeneration: MONTH_NAMES.map((month, i) => ({
      month,
      generationKwh: Math.round(annualGenerationKwh * MONTHLY_GENERATION_SHARE[i]),
    })),
  };
}

/** Convenience wrapper for the surfaces that only know a monthly bill. */
export function estimateFromMonthlyBill(monthlyBillEur: number, homeId?: string): EstimateResult {
  return estimate({ annualUsageKwh: usageFromMonthlyBill(monthlyBillEur), homeId });
}

/** Side-by-side sizes for the comparison table. Same engine, fixed sizes. */
export function systemOptions(
  annualUsageKwh: number,
  sizes: number[] = [4, 5, 6, 7, 8],
  opts: { unitRateEur?: number; exportRateEur?: number } = {},
) {
  return sizes.map((systemSizeKwp) => {
    const e = estimate({ annualUsageKwh, systemSizeKwp, ...opts });
    return {
      size: systemSizeKwp,
      generation: e.annualGenerationKwh,
      annualSaving: e.annualSavingFromSelfUseEur,
      annualExport: e.annualExportEarningsEur,
      paybackYears: e.paybackYears,
      cost: e.installCostEur,
      grant: e.grantEur,
    };
  });
}

/**
 * The size with the best return. Sized to the house first, so we recommend
 * what the household can actually use rather than the biggest array.
 */
export function recommendedSize(annualUsageKwh: number, homeId?: string): number {
  return sizeSystemKwp(annualUsageKwh, homeId);
}

/**
 * A first-year saving carried over the life of the panels AT TODAY'S PRICES
 * (Stage 1, 12 Dec 2026: Cal wants the customer to feel the 20-year future,
 * and the line must be true). Electricity and the export rate are held where
 * they are now; only the panels age, at the engine's own degradation rate.
 * total25yrSavingsEur above assumes prices rise 3% a year, so it is NOT a
 * today's-prices figure and is never labelled as one. This is the
 * conservative figure: if prices rise, the real saving is higher.
 */
export function lifetimeSavingsAtTodaysPricesEur(annualSavingEur: number, years = 25): number {
  let total = 0;
  let share = 1;
  for (let year = 1; year <= years; year += 1) {
    total += annualSavingEur * share;
    share *= 1 - ENERGY.panelDegradationPerYear;
  }
  return Math.round(total / 100) * 100;
}

export function fmtEur(n: number): string {
  return '€' + Math.round(n).toLocaleString();
}

// ─── COMMERCIAL ───────────────────────────────────────────────────────────
//
// The same engine shape as the domestic side above, with the numbers swapped
// for a business. It is still a CLOSE estimate, never a proposal: the commercial
// team sizes the real system on a half-hourly demand profile and models the
// accelerated capital allowance on the day. Everything here is deliberately
// conservative so the survey can only improve on it.
//
// What changes from domestic, and why:
//   - NO 4 kWp floor. A business sizes to its usage, and commercial arrays are
//     much larger. Sizing runs up to a 500 kWp band before a roof cap.
//   - The grant is the Non-Domestic Microgen (NDMG) scheme, NOT the domestic
//     SEAI Solar Electricity Grant. It is a DATED table (GRANT_SCHEDULES.ndmg,
//     read on seai.ie 16 Oct 2026): enhanced for applications from 6 Oct 2026
//     to 6 Jul 2027; the standard table outside that window is NOT verified on
//     seai.ie (re-verify before 6 Jul 2027). The platform reads the same
//     tables (aisolar `_shared/grants.ts`), so the website estimate and the
//     AISolar autoresponder never show two grant figures.
//   - Commercial VAT applies (13.5%), the rate the platform already uses
//     (`VAT_COMMERCIAL` in that same file). The domestic path is 0% VAT and its
//     install price is quoted VAT-inclusive; commercial cost is quoted ex-VAT
//     with the 13.5% shown on top, then the NDMG grant taken off the gross.
//   - Higher self-consumption band. Commercial demand runs through the middle of
//     the day, exactly when the panels produce, so a business uses far more of
//     its generation directly than a house does.
//
// AUDIT NOTE: the two figures that must never be invented are the grant and the
// VAT rate. Both are taken verbatim from the codebase (aisolar `_shared/quote.ts`),
// not chosen here. The install price and the modelling assumptions (day share,
// self-use band) are Solar Ireland's own conservative commercial inputs, the
// mirror of the `PRICING` block above, and are Cal's to confirm.

/** Commercial retail-rate floor: mirrors aisolar `_shared/quote.ts`
 *  `ECONOMIC_RULESET.retailRateFloor.commercial`. Used only when a real bill
 *  did not give us the business's own unit rate. */
export const COMMERCIAL_RATE_FLOOR = 0.24;

/** Commercial VAT rate: mirrors aisolar `_shared/quote.ts` `VAT_COMMERCIAL`. */
export const VAT_COMMERCIAL = 0.135; // the Irish reduced rate, as the platform has used since 22 Sep

/** No domestic floor for a business. Commercial systems are larger; size to the
 *  usage, clamped to this band before any roof cap. Band mirrors aisolar
 *  `_shared/quote.ts` `ECONOMIC_RULESET.commercialSizeBand`. */
export const COMMERCIAL_MIN_KWP = 4;
export const COMMERCIAL_MAX_KWP = 500;

/**
 * Solar Ireland's own commercial install pricing. Not evidence, a commercial
 * decision, the mirror of the domestic `PRICING` block. Quoted EX-VAT (the 13.5%
 * is added on top for a business), at a flat per-kWp that matches the platform's
 * tenant default (aisolar `pricing.ts` / `_shared/quote.ts` `DEFAULT_PRICING`
 * `perKwp: 1800`), so the site estimate agrees with the autoresponder.
 */
export const COMMERCIAL_PRICING = {
  perKwpExVatEur: 1800,
  panelWatts: 440,
} as const;

/** Commercial self-consumption band with NO battery. Higher than domestic
 *  (0.30-0.50): a business is open through the day, so far more of what the
 *  panels make is used the moment it is made. */
const COMMERCIAL_SELF_USE_MIN = 0.50;
const COMMERCIAL_SELF_USE_MAX = 0.75;

/**
 * Share of a business's electricity used while the sun is up. A commercial load
 * is daytime-heavy, so this ceiling sits well above the domestic 0.6. A real
 * bill's day/night split overrides it, as on the domestic side.
 */
const COMMERCIAL_DAY_SHARE = 0.75;

/** The NDMG table in force for an application made on this Irish calendar date (YYYY-MM-DD).
 *  A date that is not a real day ("2026-13-40") is refused, never rolled over. */
export function ndmgSchedule(asOf: string = irishDate()) {
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(asOf);
  const back = ymd ? new Date(Date.UTC(+ymd[1], +ymd[2] - 1, +ymd[3])) : null;
  if (!ymd || !back || back.getUTCFullYear() !== +ymd[1] || back.getUTCMonth() !== +ymd[2] - 1 || back.getUTCDate() !== +ymd[3]) {
    throw new Error(`"${asOf}" is not a real date`);
  }
  const hit = GRANT_SCHEDULES.ndmg.find((t) =>
    (t.appliesFrom === null || asOf >= t.appliesFrom) && (t.appliesTo === null || asOf <= t.appliesTo));
  if (!hit) throw new Error(`no NDMG table covers ${asOf}`);
  return hit;
}

/**
 * The NDMG table value, before the cost condition. The table is set by whole
 * kWp, so a part kWp counts down to the whole kWp below it (36.5 kWp is priced
 * as 36): never more than the table could pay. Under 1 kWp, nothing. Above the
 * last band, the maximum. The platform reads the same tables (aisolar
 * `_shared/grants.ts` `ndmgTableEur`); never invent a different number.
 */
export function ndmgTableEur(kwp: number, asOf: string = irishDate()): number {
  const t = ndmgSchedule(asOf);
  const whole = Math.floor(kwp + 1e-9);
  if (!(whole >= 1)) return 0;
  const top = t.bands[t.bands.length - 1];
  if (whole > top.toKwp) return t.maxEur;
  let eur = 0;
  for (const f of t.fixedEur) if (f.kwp <= whole) eur = f.eur;
  for (const b of t.bands) if (whole >= b.fromKwp) eur += (Math.min(whole, b.toKwp) - b.fromKwp + 1) * b.perKwpEur;
  return Math.min(eur, t.maxEur);
}

/**
 * Non-Domestic Microgen (NDMG) grant a business is paid: the lower of the
 * table and the cost share (45% in the enhanced window) of the invoiced cost.
 * We take it on the ex-VAT price, the conservative reading (VAT is reclaimed).
 * With no cost given, the table value comes back, to be shown as "up to".
 */
export function ndmgGrant(kwp: number, opts: { asOf?: string; costExVatEur?: number } = {}): number {
  const asOf = opts.asOf ?? irishDate();
  const table = ndmgTableEur(kwp, asOf);
  const share = ndmgSchedule(asOf).costShareCap;
  if (share === null || !opts.costExVatEur || !(opts.costExVatEur > 0)) return table;
  return Math.min(table, Math.floor(opts.costExVatEur * share));
}

/** Commercial install cost before VAT and before the grant. */
export function commercialInstallCostExVatEur(systemSizeKwp: number): number {
  return Math.round(systemSizeKwp * COMMERCIAL_PRICING.perKwpExVatEur);
}

/** Size a commercial array to the business's usage. No floor: sizes to offset
 *  about 85% of annual usage (the conservative honest target the survey
 *  improves on), clamped to the commercial band, roof cap winning. */
export function sizeCommercialKwp(annualUsageKwh: number, roofCapKwp?: number): number {
  if (annualUsageKwh <= 0) return 0;
  const ideal = (annualUsageKwh * 0.85) / ENERGY.generationPerKwp;
  const rounded = Math.round(ideal * 2) / 2;
  const sized = clamp(rounded, COMMERCIAL_MIN_KWP, COMMERCIAL_MAX_KWP);
  return roofCapKwp && roofCapKwp > 0 ? Math.min(roofCapKwp, sized) : sized;
}

/** Commercial self-consumption: a well-matched array reaches the top of the
 *  commercial band, an oversized one falls to the bottom. Same shape as the
 *  domestic `selfConsumptionRatio`, higher band. */
export function commercialSelfConsumptionRatio(annualGenerationKwh: number, annualUsageKwh: number): number {
  if (annualUsageKwh <= 0) return COMMERCIAL_SELF_USE_MIN;
  const cover = annualGenerationKwh / annualUsageKwh;
  const t = clamp((cover - 0.3) / 0.9, 0, 1);
  return clamp(
    COMMERCIAL_SELF_USE_MAX - (COMMERCIAL_SELF_USE_MAX - COMMERCIAL_SELF_USE_MIN) * t,
    COMMERCIAL_SELF_USE_MIN,
    COMMERCIAL_SELF_USE_MAX,
  );
}

/** Annual kWh implied by a monthly commercial bill. Uses the commercial rate
 *  floor when the business's own rate is unknown, and strips the standing
 *  charge as on the domestic side. */
export function commercialUsageFromMonthlyBill(monthlyBillEur: number, unitRateEur?: number): number {
  const rate = unitRateEur && unitRateEur > 0 ? unitRateEur : COMMERCIAL_RATE_FLOOR;
  const annualBill = monthlyBillEur * 12;
  const energyOnly = Math.max(annualBill - ENERGY.standingChargeAnnualEur, 100);
  return Math.round(energyOnly / rate);
}

export interface CommercialEstimateResult extends EstimateResult {
  /** The commercial VAT rate applied (fraction, e.g. 0.135). */
  vatRate: number;
  /** VAT amount in euro, included in `installCostEur`. */
  vatEur: number;
  /** Install cost before VAT and before the grant. */
  installCostExVatEur: number;
  /** Install cost after VAT, before the grant (gross). Equals `installCostEur`. */
  installCostIncVatEur: number;
}

/**
 * The commercial estimate. Panels only, conservative inputs, NDMG grant and
 * commercial VAT. Mirrors the domestic `estimate()` step for step.
 * `installCostEur` is the gross (VAT-inclusive) cost before the grant, so the
 * shared `EstimateResult` fields stay meaningful; `installCostExVatEur` and
 * `vatEur` are exposed for the cost breakdown.
 */
export function commercialEstimate(input: {
  annualUsageKwh: number;
  systemSizeKwp?: number;
  unitRateEur?: number;
  exportRateEur?: number;
  dayUsageKwh?: number;
  roofCapKwp?: number;
  /** The day the estimate is made (YYYY-MM-DD, Irish): picks the NDMG table. Default today. */
  asOf?: string;
}): CommercialEstimateResult {
  const unitRate = input.unitRateEur && input.unitRateEur > 0 ? input.unitRateEur : COMMERCIAL_RATE_FLOOR;
  const exportRate = input.exportRateEur && input.exportRateEur > 0 ? input.exportRateEur : ENERGY.exportRateEur;
  const annualUsageKwh = Math.max(Math.round(input.annualUsageKwh), 0);

  const systemSizeKwp = input.systemSizeKwp ?? sizeCommercialKwp(annualUsageKwh, input.roofCapKwp);
  const annualGenerationKwh = Math.round(systemSizeKwp * ENERGY.generationPerKwp);
  const panels = Math.round((systemSizeKwp * 1000) / COMMERCIAL_PRICING.panelWatts);

  const ratio = commercialSelfConsumptionRatio(annualGenerationKwh, annualUsageKwh);
  const daytimeUsageKwh = input.dayUsageKwh && input.dayUsageKwh > 0
    ? input.dayUsageKwh
    : annualUsageKwh * COMMERCIAL_DAY_SHARE;
  const selfConsumedKwh = Math.round(Math.min(annualGenerationKwh * ratio, daytimeUsageKwh));
  const exportedKwh = Math.max(0, annualGenerationKwh - selfConsumedKwh);

  const annualSavingFromSelfUseEur = Math.round(selfConsumedKwh * unitRate);
  const annualExportEarningsEur = Math.round(exportedKwh * exportRate);
  const totalAnnualBenefitEur = annualSavingFromSelfUseEur + annualExportEarningsEur;

  const annualBillEur = Math.round(annualUsageKwh * unitRate + ENERGY.standingChargeAnnualEur);
  const annualBillAfterSolarEur = Math.max(
    annualBillEur - totalAnnualBenefitEur,
    ENERGY.standingChargeAnnualEur,
  );
  const monthlySavingsEur = Math.round(((annualBillEur - annualBillAfterSolarEur) / 12) * 100) / 100;
  const billReductionPct = annualBillEur > 0
    ? Math.round(((annualBillEur - annualBillAfterSolarEur) / annualBillEur) * 100)
    : 0;

  const installCostExVatEur = commercialInstallCostExVatEur(systemSizeKwp);
  const vatEur = Math.round(installCostExVatEur * VAT_COMMERCIAL);
  const installCostIncVatEur = installCostExVatEur + vatEur;
  const grantEur = ndmgGrant(systemSizeKwp, { asOf: input.asOf, costExVatEur: installCostExVatEur });
  const costAfterGrantEur = Math.max(installCostIncVatEur - grantEur, 0);
  const paybackYears = totalAnnualBenefitEur > 0
    ? Math.round((costAfterGrantEur / totalAnnualBenefitEur) * 10) / 10
    : 0;

  let total25yrSavingsEur = 0;
  let generation = annualGenerationKwh;
  let rate = unitRate;
  for (let year = 1; year <= 25; year += 1) {
    const selfUsed = Math.min(generation * ratio, daytimeUsageKwh);
    const exported = Math.max(0, generation - selfUsed);
    total25yrSavingsEur += selfUsed * rate + exported * exportRate;
    generation *= 1 - ENERGY.panelDegradationPerYear;
    rate *= 1 + ENERGY.energyPriceInflationPerYear;
  }

  const co2PerYearKg = Math.round(annualGenerationKwh * ENERGY.co2PerKwh);

  return {
    annualBillEur,
    annualUsageKwh,
    systemSizeKwp,
    panels,
    annualGenerationKwh,
    selfConsumptionPct: Math.round(ratio * 100),
    selfConsumedKwh,
    exportedKwh,
    annualSavingFromSelfUseEur,
    annualExportEarningsEur,
    totalAnnualBenefitEur,
    annualBillAfterSolarEur,
    monthlyBillAfterSolarEur: Math.round((annualBillAfterSolarEur / 12) * 100) / 100,
    monthlySavingsEur,
    billReductionPct,
    installCostEur: installCostIncVatEur,
    grantEur,
    costAfterGrantEur,
    paybackYears,
    total25yrSavingsEur: Math.round(total25yrSavingsEur),
    co2PerYearKg,
    treesEquivalent: Math.round(co2PerYearKg / ENERGY.co2PerTreePerYear),
    monthlyGeneration: MONTH_NAMES.map((month, i) => ({
      month,
      generationKwh: Math.round(annualGenerationKwh * MONTHLY_GENERATION_SHARE[i]),
    })),
    vatRate: VAT_COMMERCIAL,
    vatEur,
    installCostExVatEur,
    installCostIncVatEur,
  };
}

/** Convenience wrapper for the surfaces that only know a monthly commercial bill. */
export function commercialEstimateFromMonthlyBill(
  monthlyBillEur: number,
  opts: { unitRateEur?: number; exportRateEur?: number; roofCapKwp?: number; asOf?: string } = {},
): CommercialEstimateResult {
  return commercialEstimate({
    annualUsageKwh: commercialUsageFromMonthlyBill(monthlyBillEur, opts.unitRateEur),
    ...opts,
  });
}

/** Side-by-side commercial sizes for the comparison table. Same engine, sizes
 *  derived from the recommended so the spread suits a business's scale. */
export function commercialSystemOptions(
  annualUsageKwh: number,
  recommended?: number,
  opts: { unitRateEur?: number; exportRateEur?: number; asOf?: string } = {},
) {
  const base = recommended && recommended > 0 ? recommended : sizeCommercialKwp(annualUsageKwh);
  const sizes = Array.from(
    new Set([0.6, 0.8, 1.0, 1.2, 1.4].map((f) => clamp(Math.round(base * f * 2) / 2, COMMERCIAL_MIN_KWP, COMMERCIAL_MAX_KWP))),
  ).sort((a, b) => a - b);
  return sizes.map((systemSizeKwp) => {
    const e = commercialEstimate({ annualUsageKwh, systemSizeKwp, ...opts });
    return {
      size: systemSizeKwp,
      generation: e.annualGenerationKwh,
      annualSaving: e.annualSavingFromSelfUseEur,
      annualExport: e.annualExportEarningsEur,
      paybackYears: e.paybackYears,
      cost: e.installCostEur,
      grant: e.grantEur,
    };
  });
}

/** The commercial size with the best return: sized to the business's usage. */
export function recommendedCommercialSize(annualUsageKwh: number, roofCapKwp?: number): number {
  return sizeCommercialKwp(annualUsageKwh, roofCapKwp);
}
