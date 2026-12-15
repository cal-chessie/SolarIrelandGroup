/**
 * STUB ONLY. Solar Ireland's intake Settings as DECISIONS.md and Cal's
 * answers of 13 Oct set them, held here until AISolar's owner Settings serve
 * them (backend-spec 2.2). Every value below is a Setting Cal can change in
 * AISolar; nothing here is meant to survive the switch to live mode.
 */

export const STUB_SETTINGS = {
  rulesVersion: 'ie-2026.10-stub',
  settingsUpdatedAt: '2026-10-13T06:00:00.000Z',

  estimate: {
    /** Cal: home minimum 4 kWp. DECISIONS 2: maximum 8 kWp by default (the site's unknown-home cap). */
    minKwp: 4,
    maxKwp: 8,
    /** Cal: 25-year view, saving includes export. The frozen site engine models exactly 25 years. */
    horizonYears: 25,
    /** Cal: export 18c. */
    exportRateEur: 0.18,
    /** Cal: 35c unit rate unless the bill shows its own (D5: no supplier rates). */
    unitRateDefaultEur: 0.35,
    /** The site engine's commercial floor (estimate.ts COMMERCIAL_RATE_FLOOR). */
    commercialUnitRateDefaultEur: 0.24,
    /**
     * D5 (Cal, 15 Dec 2026: "Remove it"): no supplier rates. The named-supplier
     * table lifted savings 15 to 26 percent with no official source. AISolar
     * sends an empty list too, and the intake hides the supplier question.
     */
    suppliers: [] as { name: string; unitRateEur: number }[],
    quoteValidityDays: 30,
    /** DECISIONS 2: no business price on the intake, no 25-year figure for business. */
    business: { showPrice: false, showHorizon: false },
  },

  bill: {
    /** ux-spec 3.1 amounts; Cal sanity-checks them on the first screenshots. */
    chips: {
      domestic: [80, 120, 160, 200, 250, 300],
      commercial: [500, 1000, 2000, 3000, 5000, 8000],
    },
    /** Cal: "The AI bill reader is on." In stub mode the read is a fixture. */
    readerEnabled: true,
  },

  survey: {
    timezone: 'Europe/Dublin',
    /** Cal, 13 Oct: the home survey takes 45 minutes; DECISIONS 3: 2-hour arrival window. */
    visitMinutes: 45,
    businessVisitMinutes: 90,
    arrivalWindowMinutes: 120,
    /** DECISIONS 3: Mon to Fri 9am, 11:30am, 2pm; Sat 9am, 11:30am. */
    startTimes: {
      weekday: ['09:00', '11:30', '14:00'],
      saturday: ['09:00', '11:30'],
      sunday: [] as string[],
    },
    dailyCapPerSurveyor: 3,
    minNoticeHours: 18,
    maxDaysAhead: 14,
    holdMinutes: 10,
    /** Irish public holidays, pre-filled from gov.ie (check this) and editable in Settings. */
    closedDates: [
      '2026-10-26', '2026-12-25', '2026-12-26', '2026-12-28',
      '2027-01-01', '2027-02-01', '2027-03-17', '2027-03-29', '2027-05-03',
      '2027-06-07', '2027-08-02', '2027-10-25', '2027-12-25', '2027-12-27', '2027-12-28',
    ],
    homeownerFacingName: 'Cal',
    welcomeCallName: 'Cal',
  },

  portalOrigin: 'https://aisolar.ie',
} as const;
