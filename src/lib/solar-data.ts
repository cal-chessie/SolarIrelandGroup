
/**
 * Every grant the site prices with, as DATA with the dates each table applies.
 * One schedule per scheme; src/lib/estimate.ts holds the one function per grant
 * that reads it. Read on seai.ie on 16 Oct 2026, official sources only:
 *   solar   /grants/home-energy-grants/individual-grants/solar-electricity-grant
 *   battery /grants/home-energy-grants/individual-grants/battery
 *   NDMG    /grants/business-grants/commercial-solar-pv
 * The enhanced welfare grants (up to €9,000) depend on payments an estimate
 * cannot know, so they are deliberately not modelled.
 */
/**
 * SEAI's "Higher Grant for Qualifying Welfare Payments" (Solar PV Scheme
 * Application Guide V6.0, 12 Oct 2026, page 5, read 10 Nov 2026). For a
 * homeowner who owns and lives in a home built and occupied before 2025 and
 * gets a qualifying Department of Social Protection payment, Fuel Allowance
 * (National Fuel Scheme) among them. Stated in copy only, never computed:
 * the estimate cannot know someone's payments.
 */
export const WELFARE_HIGHER_GRANT = {
  name: 'Higher Grant for Qualifying Welfare Payments',
  source: 'https://www.seai.ie/sites/default/files/2026-10/Solar-PV-Scheme-Application-Guide.pdf',
  solarMaxEur: 8400,
  batteryEur: 600,
  totalMaxEur: 9000,
} as const;

export const GRANT_SCHEDULES = {
  verifiedOn: '2026-10-16',
  /** SEAI Solar Electricity Grant: pro rata per kWp inside each tier, capped. */
  solarPv: {
    source: 'https://www.seai.ie/grants/home-energy-grants/individual-grants/solar-electricity-grant',
    tiers: [
      { uptoKwp: 2, perKwpEur: 700 },
      { uptoKwp: 4, perKwpEur: 200 },
    ],
    maxEur: 1800,
  },
  /** SEAI battery grant: a flat amount at the minimum size or above, nothing below. */
  battery: {
    source: 'https://www.seai.ie/grants/home-energy-grants/individual-grants/battery',
    minKwh: 5,
    flatEur: 600,
    /** Solar and battery together on one application. */
    maxWithSolarEur: 2400,
    /** 0% fitted with panels in the same job; 23% fitted on its own. */
    vatRate: { withPanels: 0, batteryOnly: 0.23 },
  },
  /**
   * Non-Domestic Microgen Grant, most specific table first. The enhanced table is
   * the temporary "effective 45% rate" for NEW applications from 6 Oct 2026 to
   * 6 Jul 2027 inclusive, read on seai.ie 16 Oct 2026. SEAI pays the lower of the
   * table and costShareCap of the invoiced cost (stated for the enhanced table).
   * The STANDARD table is NOT verified: seai.ie no longer publishes it, so these
   * are our Jul 2026 bands, kept only as the fallback after 6 Jul 2027. Re-verify
   * on seai.ie before then (src/__tests__/grants.test.ts fails from 1 Jun 2027).
   * Small sizes take the last fixed amount at or below them; each band adds per
   * whole kWp.
   */
  ndmg: [
    {
      id: 'ndmg-enhanced-2026',
      source: 'https://www.seai.ie/grants/business-grants/commercial-solar-pv',
      verified: true,
      appliesFrom: '2026-10-06',
      appliesTo: '2027-07-06',
      fixedEur: [
        { kwp: 1, eur: 1800 },
        { kwp: 2, eur: 3600 },
        { kwp: 3, eur: 4200 },
        { kwp: 4, eur: 4800 },
      ],
      bands: [
        { fromKwp: 7, toKwp: 20, perKwpEur: 600 },
        { fromKwp: 21, toKwp: 200, perKwpEur: 400 },
        { fromKwp: 201, toKwp: 1000, perKwpEur: 300 },
      ],
      maxEur: 325200,
      costShareCap: 0.45,
    },
    {
      id: 'ndmg-standard',
      source: 'https://www.seai.ie/grants/business-grants/commercial-solar-pv',
      // NOT verified on seai.ie (no longer published there). Re-verify before 6 Jul 2027.
      verified: false,
      appliesFrom: null,
      appliesTo: null,
      fixedEur: [
        { kwp: 1, eur: 900 },
        { kwp: 2, eur: 2400 },
      ],
      bands: [
        { fromKwp: 7, toKwp: 20, perKwpEur: 300 },
        { fromKwp: 21, toKwp: 200, perKwpEur: 200 },
        { fromKwp: 201, toKwp: 1000, perKwpEur: 150 },
      ],
      maxEur: 162600,
      costShareCap: null,
    },
  ],
} as const;

export const SOLAR_DATA = {
  grant: {
    amount: GRANT_SCHEDULES.solarPv.maxEur,
    label: '€1,800',
    authority: 'SEAI',
    // SEAI conditions for the Solar PV grant (seai.ie, 16 Oct 2026): the home
    // must have been built and occupied before 2025, have an MPRN, not have
    // drawn solar funding before, and a post-works BER must be completed before
    // the grant is paid. There is NO minimum BER to qualify - the site used to
    // claim C3 or lower, which would have turned away eligible homes.
    eligibility: 'Homeowners, including private landlords, of homes built and occupied before 2025, with a post-works BER',
    processTime: '4-8 weeks',
  },
  // The SEAI Non-Domestic Microgen Grant in its doubled window (read on
  // seai.ie 16 Oct 2026): for NEW applications from 6 Oct 2026 to 6 Jul 2027,
  // paid at the lower of the table or 45% of the invoiced cost. Copy says the
  // end date every time; ndmgDoubledLive() hides it once the window closes.
  ndmgDoubled: {
    name: 'Non-Domestic Microgen Grant',
    maxEur: GRANT_SCHEDULES.ndmg[0].maxEur,
    maxLabel: '€325,200',
    fromLabel: '6 Oct 2026',
    toLabel: '6 Jul 2027',
    appliesTo: GRANT_SCHEDULES.ndmg[0].appliesTo,
    costShareLabel: '45%',
    source: GRANT_SCHEDULES.ndmg[0].source,
  },
  // The SEAI battery grant: on top of the solar grant, on the same application.
  // The site estimate stays panels only, so this is said, never priced into it.
  batteryGrant: {
    amount: GRANT_SCHEDULES.battery.flatEur,
    label: '€600',
    minKwh: GRANT_SCHEDULES.battery.minKwh,
    minLabel: '5 kWh or more',
    withSolarMax: GRANT_SCHEDULES.battery.maxWithSolarEur,
    withSolarMaxLabel: '€2,400',
  },
  savings: {
    // These single figures are what the hero stats count up to, so they must be
    // what the engine (src/lib/estimate.ts) actually returns for a typical home,
    // not the top of the range. A 3-bed semi on a €160/month bill comes out at
    // about €1,100/yr, 6.6 years, €31k over 25 years. Ranges used in prose
    // ("€800 to €1,400") stay valid: €1,400 is reached around €200/month.
    avgAnnual: 1100,
    label: '€1,100/yr',
    // The range prose quotes. It lived only as loose text, so components drifted
    // apart: WhySolar said "€800 to €1,200" while the FAQ on the same site said
    // "€800 to €1,400" for the same system. Every range now reads from here.
    rangeMin: 800,
    rangeMax: 1400,
    rangeLabel: '€800 to €1,400',
    paybackYears: 6,
    // Optimistic headline point (energy-price inflation + export income over the
    // panels' 25yr life). total25yr/label25yr drive the hero stat and describe a
    // TYPICAL home: the engine returns about €31k over 25 years for the €160/mo
    // reference home, so "€30k+" holds there.
    total25yr: 30000,
    label25yr: '€30k+',
    // The honest hedge used in prose, so every 25-year range reads from HERE. The
    // floor is set to the engine's true minimum: even the lightest qualifying home
    // (a forced 4 kWp on an €80-100/mo bill) returns about €26,100 over 25 years,
    // so €25,000 is a floor no home falls below. It used to say €30,000, which
    // overstated the low end against the engine (estimate.ts has authority).
    range25yrLabel: '€25,000 to €50,000',
  },
  export: {
    // What is true, checked on cru.ie 2 Nov 2026: under the CRU's enduring
    // Clean Export Guarantee decision (CRU202454, 18 June 2024) suppliers pay
    // for exports on competitive, market-based tariffs that EACH SUPPLIER SETS,
    // and the CRU retained a floor of zero for flat-rate export tariffs. There
    // is no regulated minimum rate. The old "20c CRU minimum" (and the
    // "CRU/24/019" reference) was not true and is gone from the site.
    rateNote: 'each supplier sets its own export rate; the CRU sets no minimum above zero',
    cruDecision: 'CRU202454 (June 2024)',
    // The rate every estimate on the site uses: Cal's 13 Oct ruling, the figure in
    // Solar Ireland's estimate_rules on the platform, so the site and the estimate
    // email agree. It is our estimate rate, never a promise of what a supplier pays.
    estimateRatePerKwh: 0.18,
    estimateLabel: '€0.18/kWh',
    scheme: 'Clean Export Guarantee (CEG)',
    annualRange: '€410 to €480', // 4 kWp, no battery, 3,000 to 5,000 kWh homes: the engine at the estimate rate
  },
  system: {
    avgSizeKwp: 4,
    // PVGIS puts a south-facing 30 degree roof in Dublin at about 972 kWh/kWp
    // after standard losses; the national average is about 884. 950 describes a
    // good roof without assuming every roof is one.
    generationPerKwp: 950,
    panelWarranty: 25,
    installTime: '1 day',
    warrantyLabel: '25+ years',
  },
  provider: {
    name: 'Solar Ireland Group',
    phone: '+353 87 395 8424',
    phoneDisplay: '+353 87 395 8424',
    email: 'sales@solarirelandgroup.ie',
    website: 'solarirelandgroup.ie',
    whatsapp: '353873958424',
  },
  social: {
    facebook: 'https://www.facebook.com/SolarIrelandGroup',
    instagram: 'https://www.instagram.com/solarireland',
    tiktok: 'https://www.tiktok.com/@solarireland',
    threads: 'https://www.threads.com/@solarireland',
  },
  certifications: ['SEAI Registered', 'RECI Certified', 'NSAI Compliant', 'Safe Electric'],
  serviceAreas: ['Connacht', 'Leinster', 'Munster', 'Ulster'],
  coverage: {
    totalCounties: 32,
    provinces: 4,
    label: 'All 32 counties across Ireland',
  },
} as const;

/** True while the doubled NDMG window is open on this Irish calendar day. */
export function ndmgDoubledLive(today: string = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date())): boolean {
  return today <= SOLAR_DATA.ndmgDoubled.appliesTo;
}

/** The one line every business surface uses, so the wording never drifts. */
export function ndmgDoubledLine(): string {
  const n = SOLAR_DATA.ndmgDoubled;
  return `SEAI's ${n.name} is doubled to up to ${n.maxLabel} for applications from ${n.fromLabel} to ${n.toLabel}, paid at the lower of the SEAI table or ${n.costShareLabel} of cost.`;
}

/**
 * Every county we install in, by province (Stage 1, 12 Dec 2026). One list
 * for the footer's service area and the counties page, so "All 32 counties"
 * and the list under it can never disagree again (the footer listed 21).
 */
export const PROVINCE_COUNTIES = [
  { province: 'Leinster', counties: ['Dublin', 'Wicklow', 'Wexford', 'Carlow', 'Kildare', 'Meath', 'Louth', 'Longford', 'Westmeath', 'Offaly', 'Laois', 'Kilkenny'] },
  { province: 'Munster', counties: ['Cork', 'Kerry', 'Limerick', 'Clare', 'Tipperary', 'Waterford'] },
  { province: 'Connacht', counties: ['Galway', 'Mayo', 'Roscommon', 'Sligo', 'Leitrim'] },
  { province: 'Ulster', counties: ['Antrim', 'Armagh', 'Down', 'Fermanagh', 'Derry', 'Tyrone', 'Cavan', 'Monaghan', 'Donegal'] },
] as const;
