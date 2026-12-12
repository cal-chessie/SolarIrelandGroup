'use client';

/**
 * INTAKE OS: the one intake behind every door on the site.
 *
 * The call funnel (4 Nov 2026, INTAKE/design/lane-a-plan.md): Road 2, the
 * manual side. Your bill (optional), your estimate, your call, then the
 * confirmation, for a home or a business. The website sells one thing, the
 * free 15-minute call: no survey times, no Eircode field, no kWh required.
 * The ask and the confirmation are CallAsk.tsx, shared with the Bill
 * Analyser (Road 1), which also hands over what it read (carry.ts).
 *
 * Earlier, three screens (Your bill, optional; Your time; Your details) plus the
 * confirmation, for a home or a business. The Apple pass (3 Nov 2026) built
 * to INTAKE/design/APPLE-DECISIONS.md, which wins over apple-ui-spec.md,
 * apple-ux-spec.md and DECISIONS.md where they disagree: no separate home or
 * business screen; one hero figure and a receipt of three; Screen 2 as two
 * views under 1024 px (the estimate, then the times) and two equal lanes
 * from 1024; a date strip and only the real times as pills; dark only.
 *
 * Variants:
 *   layer : a full-screen layer over the page a door was on. The URL becomes
 *           /estimate?..., back walks the screens, and back from the first
 *           screen closes the layer onto the page exactly where it was.
 *   page  : a cold load or refresh of /estimate. The same
 *           intake as the page itself.
 *
 * Every figure on screen comes from /api/intake/quote and is never derived
 * here. CSS keyframes and transitions only: this file must never import
 * src/lib/motion.tsx, which silently ignores object animate props.
 */
import './intake.css';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Building2, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, House, Camera, Info, WifiOff, X } from 'lucide-react';
import type { BillReadResult, CallBillRead, IntakeConfig, Quote, Segment, SubmitResponse } from '@/lib/intake/contract';
import { cents, eur, kwp, num, years } from '@/lib/intake/format';
import { intakeExitPath, intakeHref, type IntakeOpenOptions } from '@/lib/intake/open';
import { setIntakeOpen, useCookieBannerVisible } from '@/lib/bottomLayer';
import { trackEvent } from '@/lib/analytics';
import { funnel } from '@/lib/intake/funnel';
import { buildWhatsAppUrl } from '@/lib/whatsapp';
import { MAX_UPLOAD_BYTES, TOO_BIG_LINE } from '@/lib/intake/upload';
import { BILL_PHOTO_COPY, isBillFile, isPdf, MAX_BILL_PHOTOS, MAX_BILL_TOTAL, photoId, shrinkBillPhoto, totalBytes, type BillPhoto } from '@/lib/intake/billPhotos';
import { BillPhotoTray } from './BillPhotoTray';
import { askHeadline, CallAsk, CallDone, callDoneCopy, type CallDetails } from './CallAsk';
import { takeCarry } from './carry';
import { cachedQuote, getConfig, getQuotes, readBillPhoto } from './api';
import { roughQuote } from '@/lib/intake/roughQuote';
import { lifetimeSavingsAtTodaysPricesEur } from '@/lib/estimate';
import { ndmgDoubledLine, ndmgDoubledLive, SOLAR_DATA } from '@/lib/solar-data';
import {
  clearDeviceDraft,
  doorFromSeg,
  freshDraft,
  loadDeviceDraft,
  loadSession,
  monthlyBill,
  PACKAGES,
  quoteItemOf,
  saveDeviceDraft,
  saveSession,
  segFromDoor,
  validStep,
  type DeviceDraft,
  type Draft,
  type Step,
} from './model';
import { Collapse, EuroInput, Field, NoteRow, parseEuro, PrimaryButton, Spinner, TextInput } from './ui';

export interface IntakeAppProps {
  variant: 'layer' | 'page';
  initial: IntakeOpenOptions & { stepRaw?: string | null };
  onClose?: () => void;
}

const STEP_NAME: Record<Step, string> = {
  segment: 'Get your estimate',
  bill: 'Your bill',
  time: 'Your estimate',
  details: 'Your details',
  done: 'Details sent',
};
const STEP_COUNT: Partial<Record<Step, string>> = { bill: '1 of 3', time: '2 of 3', details: '3 of 3' };
/** The typed path (Cal, 17 Nov 2026): Your bill, then Your estimate with the form beside it, then done. */
const STEP_COUNT_2: Partial<Record<Step, string>> = { bill: '1 of 2', time: '2 of 2' };

const TAG_TEXT = {
  you_told_us: 'You told us',
  from_your_bill: 'Read from your bill',
  from_your_eircode: 'From your Eircode',
  from_page: 'From the page you came from',
  assumed: 'Assumed',
} as const;
type ProvTag = keyof typeof TAG_TEXT;

const WA = (text: string) => buildWhatsAppUrl({ source: 'intake', customMessage: text });

function track(event: string, properties: Record<string, string | number | boolean | null | undefined>) {
  try {
    trackEvent({ event, properties });
  } catch {
    /* analytics never breaks the intake */
  }
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function breakpoint(): 'phone' | 'tablet' | 'desktop' {
  if (typeof window === 'undefined') return 'desktop';
  return window.innerWidth < 640 ? 'phone' : window.innerWidth < 1024 ? 'tablet' : 'desktop';
}


/** Chips are monthly bands; with "2 months" picked they show the 2-month amount. */
const perFactor = (per: 'month' | '2months') => (per === '2months' ? 2 : 1);

export default function IntakeApp({ variant, initial, onClose }: IntakeAppProps) {
  /* ── State ─────────────────────────────────────────────────────── */

  const [config, setConfig] = useState<IntakeConfig | null>(null);
  const [configFailed, setConfigFailed] = useState(false);

  // Deterministic first render (no storage reads), so the server render and
  // the first client render agree. Storage is merged in the mount effect.
  // A door that does not know the segment opens as a home, with the switch on
  // Screen 1 (APPLE-DECISIONS 1: no separate home-or-business screen).
  const [draft, setDraft] = useState<Draft>(() => {
    const d = freshDraft(initial);
    d.flowId = '';
    const seg = segFromDoor(initial.segment);
    d.segment = seg ?? 'domestic';
    d.segmentProv = seg ? 'from_page' : 'assumed';
    if (initial.bill != null) {
      d.bill = initial.bill;
      d.billText = String(initial.bill);
      d.per = initial.per === '2months' ? '2months' : 'month';
      d.billMethod = 'typed';
    }
    return d;
  });
  const [step, setStep] = useState<Step>(() => {
    const want = (initial.stepRaw as Step | null) || initial.step || 'bill';
    return want === 'time' ? 'time' : 'bill';
  });
  const [hydrated, setHydrated] = useState(false);
  /** Lanes side by side from 1024 px; under that, one view at a time. */
  const [wide, setWide] = useState(false);

  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteStatus, setQuoteStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  /** The quote service could not answer, so the figures are a rough estimate from the engine here (roughQuote). */
  const [rough, setRough] = useState(false);
  /** Typed path, "Your estimate": the two amber toggles' panels. */
  const [panels, setPanels] = useState<{ how: boolean; closer: boolean }>({ how: false, closer: false });
  /** Phones, typed "Your estimate": the sticky send bar arrives once the form is in view (it never covers the estimate first). */
  const [sendArmed, setSendArmed] = useState(false);
  const shownKey = useRef<string | null>(null);
  const [updatedFlash, setUpdatedFlash] = useState(false);
  const sharpenTick = useRef(0);
  const shownTick = useRef(0);

  const [billError, setBillError] = useState<string | null>(null);
  const [pendingChip, setPendingChip] = useState<number | null>(null);
  const [kwhOpen, setKwhOpen] = useState(false);
  const [kwhText, setKwhText] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sharpKwh, setSharpKwh] = useState('');
  const [sharpKwhError, setSharpKwhError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ status: 'idle' | 'gather' | 'reading' | 'unreadable' | 'error' | 'too_large'; preview: string | null; where: 'bill' | 'time' }>({
    status: 'idle',
    preview: null,
    where: 'bill',
  });

  const [online, setOnline] = useState(true);
  const [backOnline, setBackOnline] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [resumeOffer, setResumeOffer] = useState<DeviceDraft | null>(null);
  const [depth, setDepth] = useState(1);
  /** Once Screen 1 was on screen the switch was seen, so "Change" is not repeated later. */
  const [billSeen, setBillSeen] = useState(false);

  const cookiePending = useCookieBannerVisible();

  const rootRef = useRef<HTMLDivElement>(null);
  const h1Ref = useRef<HTMLHeadingElement>(null);
  const depthRef = useRef(1);
  const draftRef = useRef(draft);
  const stepRef = useRef(step);
  const actionsRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const billInputRef = useRef<HTMLInputElement>(null);
  const photoRowRef = useRef<HTMLDivElement>(null);
  /** The photos gathered for one read (1 Dec 2026): the front, the back, more bills. */
  const [shots, setShots] = useState<BillPhoto[]>([]);
  const [shotsNote, setShotsNote] = useState<string | null>(null);
  const shotsRef = useRef<BillPhoto[]>([]);
  shotsRef.current = shots;
  const sheetRef = useRef<HTMLDivElement>(null);
  const sheetOpenerRef = useRef<HTMLElement | null>(null);
  const openerRef = useRef<Element | null>(null);
  const scrollYRef = useRef(0);
  const closedRef = useRef(false);
  const openedAt = useRef(0);
  const claimedRef = useRef(false);
  const firstStepRef = useRef<Step | null>(null);

  draftRef.current = draft;
  stepRef.current = step;

  const update = useCallback((patch: Partial<Draft> | ((d: Draft) => Partial<Draft>)) => {
    setDraft((d) => ({ ...d, ...(typeof patch === 'function' ? patch(d) : patch) }));
  }, []);
  const updateCall = useCallback((patch: Partial<CallDetails>) => {
    setDraft((d) => ({ ...d, call: { ...d.call, ...patch } }));
  }, []);

  const seg = draft.segment;
  const isBiz = seg === 'commercial';
  const figures = quote?.hasBasis ? quote.figures : null;
  const hasBasis = draft.bill != null || draft.annualKwh != null;
  /** The typed path: a figure they gave us, no bill read. Every word on it must be true for a typed amount. */
  const typed = hasBasis && !draft.billRead;
  /** A priced quote rides with the request, so AISolar really emails the estimate (CallAsk's rule). */
  const emailable = !!quote?.quoteToken;
  /** From 1024 with no bill at all (skipped): nothing to show on an estimate step, so the ask sits beside "No bill, no problem". */
  const askOnTime = step === 'time' && wide && !hasBasis;
  /**
   * The typed path's pay-off (Cal, 17 Nov 2026): "Your estimate" reveals the
   * number and holds the contact form beside it (under it on phones). A bill
   * photo keeps its own estimate step and contact step.
   */
  const merged = step === 'time' && typed;

  /* ── URL and history ───────────────────────────────────────────── */

  const urlFor = useCallback((s: Step, d: Draft = draftRef.current) => {
    const base = intakeHref({
      door: d.door,
      segment: doorFromSeg(d.segment),
      bill: d.bill,
      per: d.per,
      pkg: d.pkg,
      county: d.countyContext,
      src: d.src,
    });
    if (s === 'segment') return base;
    return `${base}${base.includes('?') ? '&' : '?'}step=${s}`;
  }, []);

  const go = useCallback(
    (next: Step, opts: { replace?: boolean } = {}) => {
      const d = opts.replace ? depthRef.current : depthRef.current + 1;
      const state = { ...(window.history.state || {}), si: 1, sid: 'intake', d, step: next };
      if (opts.replace) window.history.replaceState(state, '', urlFor(next));
      else window.history.pushState(state, '', urlFor(next));
      depthRef.current = d;
      setDepth(d);
      setStep(next);
    },
    [urlFor],
  );

  const finishClose = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    const d = draftRef.current;
    track('intake_close', { last_step: stepRef.current, ms_since_open: Date.now() - openedAt.current, door: d.door });
    setIntakeOpen(false);
    if (variant === 'layer') {
      const b = document.body;
      b.style.position = '';
      b.style.top = '';
      b.style.left = '';
      b.style.right = '';
      b.style.width = '';
      window.scrollTo(0, scrollYRef.current);
      const el = openerRef.current as HTMLElement | null;
      if (el && typeof el.focus === 'function') el.focus({ preventScroll: true });
    }
    onClose?.();
  }, [onClose, variant]);

  const close = useCallback(() => {
    if (variant === 'layer') {
      const d = depthRef.current;
      if (d > 0 && window.history.state?.si) window.history.go(-d);
      else finishClose();
      return;
    }
    // Back where they came from (the door's page, or a same-site referrer), never off-site; else the homepage analyser.
    const to = intakeExitPath();
    window.location.assign(to);
  }, [finishClose, variant]);

  const back = useCallback(() => {
    if (depthRef.current > 1) window.history.back();
    else close();
  }, [close]);

  /* ── Mount: merge storage, claim the history entry, lock the page ─ */

  useEffect(() => {
    openedAt.current = Date.now();
    openerRef.current = document.activeElement;
    const session = loadSession();
    let d: Draft = draftRef.current;
    const fromUrlStep = (initial.stepRaw as Step | null) || null;
    if (session) {
      const base = session.result && fromUrlStep !== 'done' ? { ...freshDraft(initial), call: session.call } : session;
      d = { ...base, door: initial.door || base.door, src: initial.src ?? base.src, pkg: initial.pkg ?? base.pkg, countyContext: initial.county ?? base.countyContext };
      const seg0 = segFromDoor(initial.segment);
      if (seg0) {
        d.segment = seg0;
        d.segmentProv = 'from_page';
      }
      if (initial.bill != null) {
        d.bill = initial.bill;
        d.billText = String(initial.bill);
        d.per = initial.per === '2months' ? '2months' : 'month';
        d.billMethod = 'typed';
        d.skipped = false;
      }
    } else {
      d = { ...d };
    }
    if (!d.segment) {
      d.segment = 'domestic';
      d.segmentProv = 'assumed';
    }
    if (!d.flowId) d.flowId = freshDraft().flowId;

    // From the Bill Analyser: whatever it read comes over, so nothing is typed twice.
    const carry = initial.door?.startsWith('analyser') ? takeCarry() : null;
    if (carry) {
      const r = carry.read ?? {};
      d.segment = carry.segment;
      d.segmentProv = 'from_page';
      d.carry = { from: carry.from, supplier: r.supplier ?? null, eircode: r.eircode ?? null, mprn: r.mprn ?? null, address: r.address ?? null };
      if (r.accountName && !d.call.name) d.call = { ...d.call, name: r.accountName };
      const has = r.unitRateEur != null || r.standingChargeAnnualEur != null || r.annualKwh != null;
      if (has) {
        const dayR = r.dayKwh ?? null;
        const nightR = r.nightKwh ?? null;
        const yr = r.annualKwh ?? null;
        const split = dayR !== null && nightR !== null && yr !== null && dayR + nightR > 0 ? { day: Math.round((yr * dayR) / (dayR + nightR)), night: Math.round((yr * nightR) / (dayR + nightR)) } : null;
        const br: BillReadResult = {
          amountEur: r.amountEur != null && r.period ? r.amountEur : null,
          period: r.period ?? null,
          supplier: null,
          annualKwh: yr,
          unitRateEur: r.unitRateEur ?? null,
          standingChargeAnnualEur: r.standingChargeAnnualEur ?? null,
          dayKwh: split ? split.day : null,
          nightKwh: split ? split.night : null,
        };
        d.billRead = br;
        if (r.annualKwh != null) d.annualKwh = r.annualKwh;
      }
    }

    let first: Step;
    if (variant === 'page' && fromUrlStep) first = validStep(fromUrlStep, d);
    else if (initial.step) first = validStep(initial.step, d);
    else first = 'bill';
    // No call-only road (Cal, 17 Nov 2026): a link to "Your estimate" with no bill
    // (an old /book-survey link) opens on Screen 1, where a chip gets them an estimate.
    if (first === 'time' && d.bill == null && d.annualKwh == null) first = 'bill';
    firstStepRef.current = first;

    // Same device, half-finished: offer to pick up (ux-spec 2.4).
    const dd = loadDeviceDraft();
    if (dd && d.bill == null && first === 'bill') setResumeOffer(dd);

    setDraft(d);
    draftRef.current = d;
    setStep(first);
    stepRef.current = first;

    // Claim the history entry once. React's dev StrictMode runs this effect
    // twice; a second push would leave a stray entry that back lands on.
    if (!claimedRef.current) {
      const state = { ...(window.history.state || {}), si: 1, sid: 'intake', d: 1, step: first };
      if (variant === 'layer') window.history.pushState(state, '', urlFor(first, d));
      else window.history.replaceState(state, '', urlFor(first, d));
      depthRef.current = 1;
      setDepth(1);
      scrollYRef.current = window.scrollY;
      claimedRef.current = true;
    }

    setIntakeOpen(true, { layer: variant === 'layer' });
    if (variant === 'layer') {
      const b = document.body;
      b.style.position = 'fixed';
      b.style.top = `-${scrollYRef.current}px`;
      b.style.left = '0';
      b.style.right = '0';
      b.style.width = '100%';
    }
    setHydrated(true);
    setOnline(navigator.onLine);
    track('intake_door_open', {
      door: d.door,
      preset_segment: d.segmentProv === 'from_page' ? d.segment : null,
      segment_prov: d.segmentProv === 'from_page' ? 'from_page' : d.segmentProv === 'assumed' ? 'default' : 'you_told_us',
      entered_at: first,
      breakpoint: breakpoint(),
      flow_id: d.flowId,
    });

    let alive = true;
    getConfig().then((c) => {
      if (!alive) return;
      if (c) setConfig(c);
      else setConfigFailed(true);
    });
    return () => {
      alive = false;
      if (!closedRef.current) {
        setIntakeOpen(false);
        if (variant === 'layer') {
          const b = document.body;
          b.style.position = '';
          b.style.top = '';
          b.style.width = '';
        }
      }
    };
    // Mount only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Lanes from 1024: one listener, so the markup can follow (h1 vs h2, sheet vs disclosure). */
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  /* Back and forward walk the screens; back past the first closes. */
  useEffect(() => {
    const onPop = () => {
      const s = window.history.state as { si?: number; d?: number; step?: Step } | null;
      if (!s?.si) {
        if (variant === 'layer') finishClose();
        return;
      }
      const d = draftRef.current;
      depthRef.current = s.d ?? 1;
      setDepth(s.d ?? 1);
      if (d.result) {
        // After a booking, back leaves the flow; it never returns to a form.
        if (variant === 'layer') window.history.go(-(s.d ?? 1));
        else window.location.replace('/');
        return;
      }
      const target = validStep(s.step ?? 'bill', d);
      setSheetOpen(false);
      setStep(target);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [finishClose, variant]);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    const el = sheetOpenerRef.current;
    if (el) setTimeout(() => el.focus({ preventScroll: true }), 0);
  }, []);

  /* Escape closes the sheet or menu first, then the layer (keeping the draft, ux-spec 8.1). */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (sheetOpen) {
        e.preventDefault();
        closeSheet();
        return;
      }
      if (variant !== 'layer') return;
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close, closeSheet, sheetOpen, variant]);

  /* The phone sheet: focus moves in, Tab stays in, the page behind holds still. */
  useEffect(() => {
    if (!sheetOpen || wide) return;
    const el = sheetRef.current;
    const root = rootRef.current;
    const prevOverflow = root?.style.overflowY ?? '';
    if (root && variant === 'layer') root.style.overflowY = 'hidden';
    const t = setTimeout(() => el?.querySelector<HTMLElement>('[data-sheet-title]')?.focus({ preventScroll: true }), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !el) return;
      const f = Array.from(el.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex="0"]')).filter((n) => !n.closest('[inert]') && n.offsetParent !== null);
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      if (root && variant === 'layer') root.style.overflowY = prevOverflow;
    };
  }, [sheetOpen, wide, variant]);

  /* Online and offline. */
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      setOnline(true);
      setBackOnline(true);
      t = setTimeout(() => setBackOnline(false), 3000);
    };
    const off = () => {
      setOnline(false);
      setBackOnline(false);
    };
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      if (t) clearTimeout(t);
    };
  }, []);

  /* The bar rides above the keyboard (iOS ignores resizes-content). */
  useEffect(() => {
    const vv = window.visualViewport;
    const root = rootRef.current;
    if (!vv || !root) return;
    const fit = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      root.style.setProperty('--si-kb', `${kb > 80 ? kb : 0}px`);
      root.dataset.kb = kb > 80 ? 'up' : 'down';
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
    };
  }, []);

  /* Nothing hides under the bar: content keeps the bar's height free. */
  useEffect(() => {
    const root = rootRef.current;
    const el = actionsRef.current;
    if (!root) return;
    if (!el) {
      root.style.setProperty('--si-bar-space', '0px');
      return;
    }
    const measure = () => {
      const fixed = getComputedStyle(el).position === 'fixed' && getComputedStyle(el).display !== 'none';
      root.style.setProperty('--si-bar-space', fixed ? `${el.offsetHeight}px` : '0px');
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  });

  /* Keep the tab's copy current (refresh and resume work). */
  useEffect(() => {
    if (!hydrated) return;
    const t = setTimeout(() => saveSession(draft), 150);
    return () => clearTimeout(t);
  }, [draft, hydrated]);

  /* The URL follows segment and bill, never anything personal. */
  useEffect(() => {
    if (!hydrated) return;
    const s = window.history.state;
    if (s?.si) window.history.replaceState(s, '', urlFor(stepRef.current));
  }, [draft.segment, draft.bill, draft.per, hydrated, urlFor]);

  /* The quote for what they have given, re-priced in place on any change. */
  const qItem = useMemo(() => quoteItemOf(draft), [draft]);
  const qKey = qItem ? JSON.stringify(qItem) : null;
  useEffect(() => {
    if (!hydrated) return;
    if (!qItem) {
      setQuote(null);
      setQuoteStatus('idle');
      return;
    }
    const hit = cachedQuote(qItem);
    if (hit) {
      setQuote(hit);
      setRough(false);
      setQuoteStatus('ready');
      return;
    }
    let alive = true;
    setQuoteStatus('loading');
    getQuotes([qItem]).then((r) => {
      if (!alive) return;
      if (r && r[0]) {
        setQuote(r[0]);
        setRough(false);
        setQuoteStatus('ready');
        return;
      }
      // The quote service is down or off. A typed amount still gets a rough
      // estimate from the same engine, never a dead end.
      const fallback = roughQuote(qItem);
      if (fallback.hasBasis) {
        track('intake_quote_rough', { segment: qItem.segment, flow_id: draftRef.current.flowId });
        setQuote(fallback);
        setRough(true);
        setQuoteStatus('ready');
      } else {
        setQuote(null);
        setRough(false);
        setQuoteStatus('error');
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey, hydrated]);

  /* "Updated" for three seconds after a change in the sheet lands. */
  useEffect(() => {
    if (quoteStatus !== 'ready' || !figures) return;
    if (sharpenTick.current > shownTick.current) {
      shownTick.current = sharpenTick.current;
      setUpdatedFlash(true);
      setAnnounce(`Estimate updated: about ${eur(figures.annualSavingEur)} a year`);
      const t = setTimeout(() => setUpdatedFlash(false), 3000);
      return () => clearTimeout(t);
    }
    // Once per arrival on "Your estimate" with this quote. A tapped amount is
    // often priced before the step changes, so the step is a dependency too.
    const key = `${qKey}|${draft.billRead ? 'read' : 'typed'}`;
    if (step === 'time' && shownKey.current !== key) {
      shownKey.current = key;
      setAnnounce(`Estimate ready: about ${eur(figures.annualSavingEur)} a year`);
      track('intake_estimate_shown', { at_minimum: figures.sizedAtMinimum, kwp_band: Math.round(figures.kwp), segment: seg, flow_id: draft.flowId });
      if (typed) track('typed_estimate_shown', { method: draft.billMethod ?? 'kwh', rough, kwp_band: Math.round(figures.kwp), segment: seg, flow_id: draft.flowId });
    }
    if (step !== 'time') shownKey.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quote, quoteStatus, step]);

  /* The six chips are priced in one call while Screen 1 is open. */
  useEffect(() => {
    if (step !== 'bill' || !seg || !config) return;
    const amounts = isBiz ? config.bill.chips.commercial : config.bill.chips.domestic;
    const items = amounts
      .map((a) => quoteItemOf({ ...draftRef.current, bill: a * perFactor(draftRef.current.per), annualKwh: null, billRead: null }))
      .filter((q): q is NonNullable<typeof q> => q != null);
    void getQuotes(items);
  }, [step, seg, config, isBiz, draft.per]);

  const billNow = parseEuro(draft.billText);

  /* Phones, typed "Your estimate": arm the sticky send once the form comes into view or takes focus. */
  useEffect(() => {
    if (!merged || wide) {
      setSendArmed(false);
      return;
    }
    const lane = rootRef.current?.querySelector<HTMLElement>('.si-lane--right');
    if (!lane) return;
    const arm = () => setSendArmed(true);
    const io = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((es) => es.some((x) => x.isIntersecting) && arm(), { rootMargin: '0px 0px -25% 0px' }) : null;
    io?.observe(lane);
    lane.addEventListener('focusin', arm);
    return () => {
      io?.disconnect();
      lane.removeEventListener('focusin', arm);
    };
  }, [merged, wide]);

  /* Each screen: focus its heading, start at the top, say where we are. */
  useEffect(() => {
    if (!hydrated) return;
    const root = rootRef.current;
    if (variant === 'layer' && root) root.scrollTop = 0;
    else window.scrollTo(0, 0);
    const t = setTimeout(() => h1Ref.current?.focus({ preventScroll: true }), 30);
    if (step === 'details' || askOnTime || merged) track('intake_ask_shown', { segment: seg, view: wide ? 'lanes' : 'ask', flow_id: draftRef.current.flowId });
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, hydrated]);

  useEffect(() => {
    if (step === 'bill') setBillSeen(true);
  }, [step]);

  /* ── Actions ───────────────────────────────────────────────────── */

  const [segAskAgain, setSegAskAgain] = useState(false);
  const chooseSegment = (s: Segment) => {
    const was = draftRef.current.segment;
    if (s === was && draftRef.current.segmentProv === 'you_told_us') return;
    update({ segment: s, segmentProv: 'you_told_us' });
    track('intake_segment_chosen', { value: s, changed: !!was && was !== s, flow_id: draft.flowId });
  };

  const commitBill = (amount: number, method: 'typed' | 'chip', per: 'month' | '2months') => {
    update((d) => {
      const nd = { ...d, bill: amount, billText: String(amount), per, billMethod: method, skipped: false };
      saveDeviceDraft(nd);
      return nd;
    });
    track('intake_bill_given', { method, per, band: Math.round(amount / 25) * 25, segment: seg, flow_id: draft.flowId });
    setResumeOffer(null);
  };

  const onBillSubmit = (e: FormEvent) => {
    e.preventDefault();
    const amount = parseEuro(draft.billText);
    const kwh = kwhOpen ? Number(kwhText.replace(/[,\s]/g, '')) : NaN;
    const kwhOk = Number.isFinite(kwh) && kwh >= 100;
    if (amount == null && !kwhOk) {
      // Not an error: nothing is wrong yet (ui-spec 4.3). Calm words, amber edge.
      setBillError('Type a rough amount or tap the closest.');
      billInputRef.current?.focus();
      return;
    }
    setBillError(null);
    if (kwhOk) update({ annualKwh: Math.round(kwh) });
    // A tapped amount that was not changed since keeps its method.
    const method = amount != null && pendingChip === amount ? 'chip' : 'typed';
    if (amount != null) commitBill(amount, method, draft.per);
    else update({ skipped: false });
    track('typed_see_estimate_click', {
      method: amount != null ? method : 'kwh',
      band: amount != null ? Math.round(amount / 25) * 25 : null,
      per: draft.per,
      segment: seg,
      flow_id: draft.flowId,
    });
    setPanels({ how: false, closer: false });
    go('time');
  };

  /** A tapped amount only selects (Cal, 17 Nov 2026). "See my estimate" moves on. */
  const onChip = (amount: number) => {
    // The chips follow the period they picked (Cal, 18 Nov 2026: "it keeps
    // going to monthly"). A tap used to force "a month" back on.
    setPendingChip(amount);
    setBillError(null);
    update({ billText: String(amount) });
  };

  /**
   * "See how we worked this out" and "Make it more accurate": the two quiet
   * disclosure rows are the toggles. An opened panel is brought into view.
   */
  const togglePanel = (key: 'how' | 'closer') => {
    const opening = !panels[key];
    setPanels((p) => ({ ...p, [key]: opening }));
    if (!opening) return;
    track('typed_expand', { panel: key, segment: seg, flow_id: draftRef.current.flowId });
    setTimeout(() => {
      const el = rootRef.current?.querySelector<HTMLElement>(`[data-xp="${key}"]`);
      const r = el?.getBoundingClientRect();
      if (el && r && r.top > window.innerHeight * 0.75) el.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }, 60);
  };

  const onResume = () => {
    const r = resumeOffer;
    if (!r) return;
    update({ segment: r.segment, segmentProv: 'you_told_us', bill: r.bill, billText: String(r.bill), per: r.per, pkg: r.pkg ?? draftRef.current.pkg, billMethod: 'typed', skipped: false });
    setResumeOffer(null);
    track('intake_resume', { from: 'device' });
    go('time');
  };

  const onStartAgain = () => {
    clearDeviceDraft();
    setResumeOffer(null);
  };

  const addMyBill = () => {
    go('bill');
    setTimeout(() => billInputRef.current?.focus(), 80);
  };

  /** Typed path, estimate step: add the bill without losing a thing. The read lands on this same estimate. */
  const addBillForSharper = () => {
    track('typed_add_bill_click', { segment: seg, method: draftRef.current.billMethod ?? 'kwh', flow_id: draftRef.current.flowId });
    fileRef.current?.click();
  };

  const clearShots = () => {
    for (const p of shotsRef.current) if (p.url) URL.revokeObjectURL(p.url);
    setShots([]);
    setShotsNote(null);
  };

  /**
   * Photos in (Cal, 1 Dec 2026: "more pictures"). They gather in place of the
   * photo row, with the quiet ask for the back of the bill and another bill;
   * "Read my bill" sends them all in one read, so one photo still works.
   */
  const onPhotosPicked = async (list: File[], where: 'bill' | 'time') => {
    if (!list.length) return;
    const before = shotsRef.current.length;
    if (!before) {
      track('intake_photo', { result: 'picked' });
    } else {
      track('intake_photo', { result: 'more', count: before + list.length });
    }
    const room = MAX_BILL_PHOTOS - before;
    let note: string | null = list.length > room ? BILL_PHOTO_COPY.full : null;
    let total = totalBytes(shotsRef.current);
    const added: BillPhoto[] = [];
    for (const f of list.slice(0, Math.max(0, room)).filter(isBillFile)) {
      const file = await shrinkBillPhoto(f);
      // Over the upload cap: say so before a byte is sent (M9).
      if (file.size > MAX_UPLOAD_BYTES) {
        note = TOO_BIG_LINE;
        continue;
      }
      if (total + file.size > MAX_BILL_TOTAL) {
        note = BILL_PHOTO_COPY.tooBigTogether;
        continue;
      }
      total += file.size;
      const pdf = isPdf(file);
      added.push({ id: photoId(), file, pdf, url: pdf ? null : URL.createObjectURL(file) });
    }
    if (!added.length && !before) {
      setPhoto({ status: note === TOO_BIG_LINE || note === BILL_PHOTO_COPY.tooBigTogether ? 'too_large' : 'unreadable', preview: null, where });
      track('intake_photo', { result: 'too_large' });
      funnel('read_fail', { door: 'intake', reason: 'too_large' });
      return;
    }
    setShots((s) => [...s, ...added]);
    setShotsNote(note);
    setPhoto({ status: 'gather', preview: null, where });
    setAnnounce(added.length ? (before + added.length === 1 ? 'Photo added' : `${before + added.length} photos added`) : note ?? '');
  };

  const removeShot = (id: string) => {
    const gone = shotsRef.current.find((p) => p.id === id);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    const left = shotsRef.current.filter((p) => p.id !== id);
    setShotsNote(null);
    setShots(left);
    if (!left.length) setPhoto((p) => ({ ...p, status: 'idle' }));
    setAnnounce(left.length ? `Removed. ${left.length === 1 ? '1 photo' : `${left.length} photos`} left.` : 'Removed.');
  };

  const onPhotoPicked = async (where: 'bill' | 'time') => {
    const files = shotsRef.current.map((p) => p.file);
    if (!files.length) return;
    const first = shotsRef.current[0];
    // The first photo shows while reading; the URL is the tray's, freed when the tray clears.
    const preview = first?.url ?? null;
    setPhoto({ status: 'reading', preview, where });
    track('intake_photo', { result: 'started', photos: files.length });
    funnel('upload_started', { door: 'intake', method: 'photo' });
    const started = Date.now();
    const r = await readBillPhoto(files);
    if (!r.ok) {
      // The row says what went wrong and offers "Try again", which starts a fresh set.
      clearShots();
      setPhoto({ status: r.reason === 'unreadable' ? 'unreadable' : r.reason === 'too_large' ? 'too_large' : 'error', preview: null, where });
      track('intake_photo', { result: 'failed', ms: Date.now() - started });
      funnel('read_fail', { door: 'intake', reason: r.reason });
      // The row changes in place; nothing ever sits under the bar (ui-spec 4.5).
      setTimeout(() => photoRowRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 40);
      return;
    }
    const read = r.read;
    track('intake_photo', { result: 'read', ms: Date.now() - started, fields_read: Object.values(read).filter((v) => v != null).length });
    funnel('read_ok', { door: 'intake' });
    const supplierKnown = read.supplier && config?.estimate.suppliers.some((s) => s.name === read.supplier) ? read.supplier : null;
    // "Updated" only when an estimate on screen changes; a first read is not an update.
    if (where === 'time' && stepRef.current === 'time') sharpenTick.current += 1;
    update((d) => ({
      billRead: read,
      bill: read.amountEur ?? d.bill,
      billText: read.amountEur != null ? String(read.amountEur) : d.billText,
      per: read.period === 'two_months' ? '2months' : read.period === 'month' ? 'month' : d.per,
      billMethod: 'photo',
      annualKwh: read.annualKwh ?? d.annualKwh,
      supplier: supplierKnown ?? d.supplier,
      skipped: false,
    }));
    clearShots();
    setPhoto({ status: 'idle', preview: null, where });
    if (where === 'bill' || stepRef.current !== 'time') go('time');
  };

  const pickSupplier = (name: string | null) => {
    sharpenTick.current += 1;
    update({ supplier: name });
    track('intake_assumption_changed', { field: 'supplier' });
  };

  const applyKwh = () => {
    const k = Number(sharpKwh.replace(/[,\s]/g, ''));
    if (!Number.isFinite(k) || k < 100) {
      setSharpKwhError('Type your yearly use in kWh, for example 4,200.');
      return;
    }
    setSharpKwhError(null);
    sharpenTick.current += 1;
    update({ annualKwh: Math.round(k), billRead: null });
    track('intake_assumption_changed', { field: 'kwh' });
  };

  const openSheet = (e: { currentTarget: HTMLElement }) => {
    sheetOpenerRef.current = e.currentTarget;
    setSheetOpen((o) => !o);
    track('intake_how_opened', { segment: seg });
  };

  /** The call is booked in: the confirmation replaces the form, and back leaves the flow. */
  const onCallSent = (res: SubmitResponse, details: CallDetails, sent: { estimate: boolean }) => {
    clearDeviceDraft();
    const d = draftRef.current;
    const next = { ...d, call: details, result: res, callEstimate: sent.estimate };
    setDraft(next);
    draftRef.current = next;
    saveSession(next);
    const st = { ...(window.history.state || {}), si: 1, sid: 'intake', d: depthRef.current, step: 'done' };
    window.history.replaceState(st, '', urlFor('done', next));
    setStep('done');
    setAnnounce(callDoneCopy({ held: !!res.fallback, first: '', estimate: sent.estimate, typed }).announce);
  };

  /* ── Pieces ────────────────────────────────────────────────────── */

  const prov = (p: ProvTag | 'estimate' | 'settings') => ({ 'data-figure': '', 'data-prov': p });
  const waLink = WA('Hi Solar Ireland, I have a question about solar.');

  const trustLine = (
    <p className="si-foot-line">
      <span>SEAI registered installer</span>
      <span aria-hidden="true">·</span>
      <span>RECI registered</span>
      <span aria-hidden="true">·</span>
      <span>
        Questions?{' '}
        <a href={waLink} target="_blank" rel="noopener noreferrer">
          WhatsApp us
        </a>
      </span>
    </p>
  );
  const legalLine = (
    <p className="si-foot-line">
      <a href="/privacy" target="_blank" rel="noopener">
        Privacy
      </a>
      <span aria-hidden="true">·</span>
      <a href="/terms" target="_blank" rel="noopener">
        Terms
      </a>
      <span aria-hidden="true">·</span>
      <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('cookie-consent-open-settings'))}>
        Cookie settings
      </button>
    </p>
  );

  /** The cookie line: the first screen only, at the foot of its content, never sticky (APPLE-DECISIONS 7). */
  const cookieLine =
    cookiePending && depth === 1 ? (
      <div className="si-cookie" role="region" aria-label="Cookies">
        <p>Cookies: essential only, unless you say otherwise.</p>
        <div className="si-cookie__actions">
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('sig:cookie-action', { detail: 'accept' }))}>
            Accept all
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('sig:cookie-action', { detail: 'reject' }))}>
            Essential only
          </button>
          <span aria-hidden="true">·</span>
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('cookie-consent-open-settings'))}>
            Manage
          </button>
        </div>
      </div>
    ) : null;

  /** "Change" where the segment was set for them (DECISIONS 3), back to the switch on Screen 1. */
  const segTag =
    draft.segmentProv !== 'you_told_us' && !billSeen ? (
      <div className="si-seg-tag">
        {isBiz ? <Building2 size={16} aria-hidden="true" /> : <House size={16} aria-hidden="true" />}
        <span>{isBiz ? 'For your business' : 'For your home'}</span>
        <span className="si-seg-tag__dot" aria-hidden="true">
          ·
        </span>
        <button type="button" className="si-btn--quiet" onClick={() => go('bill')} aria-label={`Change: ${isBiz ? 'for your business' : 'for your home'}`}>
          Change
        </button>
      </div>
    ) : null;

  /* ── Screen 1: your bill ──────────────────────────────────────── */

  /** From the Bill Analyser: say why they are here and what came with them, once. */
  const carried = draft.carry;
  const carryWhy: Record<string, string> = {
    offline: 'Our bill reader is having a rest, so three quick questions instead.',
    unreadable: "We couldn't read that bill clearly, so three quick questions instead.",
    not_bill: "That didn't look like an electricity bill, so three quick questions instead.",
    timeout: 'Your bill took too long to read, so three quick questions instead.',
    rate_limited: 'Our bill reader needs a minute, so three quick questions instead.',
    too_big: 'That file was too big for us, so three quick questions instead.',
    wrong_type: "We couldn't open that file, so three quick questions instead.",
  };
  const carriedBits = carried ? [carried.supplier ? carried.supplier : null, draft.call.name ? 'your name' : null, carried.eircode ? 'your Eircode' : null].filter(Boolean) : [];
  const carryNote =
    carried && step === 'bill' && (carryWhy[carried.from] || carriedBits.length) ? (
      <div className="si-mb-12" data-carry={carried.from}>
        <NoteRow plain icon={<Info size={16} aria-hidden="true" />}>
          {carryWhy[carried.from] ?? ''}
          {carriedBits.length ? ` We kept ${carriedBits.join(' and ')} from your bill.` : ''}
        </NoteRow>
      </div>
    ) : null;

  const resumeRow = resumeOffer ? (
    <div className="si-resume">
      <Clock size={16} aria-hidden="true" />
      <p>
        Pick up where you left off?{' '}
        <b>
          {resumeOffer.segment === 'commercial' ? 'Business' : 'Home'}, about{' '}
          <span {...prov('you_told_us')}>{eur(resumeOffer.per === '2months' ? resumeOffer.bill / 2 : resumeOffer.bill)}</span> a month.
        </b>
      </p>
      <div className="si-resume__actions">
        <button type="button" className="si-btn si-btn--secondary si-btn--sm" onClick={onResume}>
          Continue
        </button>
        <button type="button" className="si-btn--quiet" onClick={onStartAgain}>
          Start again
        </button>
      </div>
    </div>
  ) : null;

  const chips = config ? (isBiz ? config.bill.chips.commercial : config.bill.chips.domestic) : isBiz ? [500, 1000, 2000, 3000, 5000, 8000] : [80, 120, 160, 200, 250, 300];
  const readerOn = !!config?.bill.readerEnabled;
  /** While the intake config loads, the photo row keeps its place (hidden), so nothing under it moves when it lands. */
  const readerPending = !config && !configFailed;

  const fileInput = readerOn ? (
    <input
      ref={fileRef}
      type="file"
      accept="image/*,application/pdf"
      className="si-sr"
      tabIndex={-1}
      aria-hidden="true"
      multiple
      onChange={(e) => {
        const f = Array.from(e.target.files ?? []);
        e.target.value = '';
        void onPhotosPicked(f, stepRef.current === 'time' ? 'time' : 'bill');
      }}
    />
  ) : null;

  const photoRow = (where: 'bill' | 'time', placeholder = false) => {
    if (!readerOn && !placeholder) return null;
    const here = photo.where === where;
    if (photo.status === 'gather' && here && shots.length) {
      return (
        <div ref={photoRowRef} data-photo-gather="">
          <p className="si-small">Want a more accurate read? One photo is enough. The back of the bill and other bills add more figures.</p>
          <div className="si-mt-12">
            <BillPhotoTray
              photos={shots}
              note={shotsNote}
              onRemove={removeShot}
              onAdd={(why) => {
                track('intake_photo', { result: 'add_click', why });
                fileRef.current?.click();
              }}
            />
          </div>
          <button type="button" className="si-btn si-btn--secondary si-mt-12" onClick={() => void onPhotoPicked(where)} data-photo-read="">
            {shots.length > 1 ? `Read all ${shots.length}` : 'Read my bill'}
          </button>
        </div>
      );
    }
    if (photo.status === 'reading' && here) {
      return (
        <div className="si-photo si-photo--reading" role="status" ref={photoRowRef}>
          <span className="si-reading__thumb" aria-hidden="true">
            {photo.preview ? <img src={photo.preview} alt="" /> : null}
            <span className="si-reading__line" />
          </span>
          <span className="si-photo__text">
            <span className="si-photo__title">
              Reading your bill <Spinner />
            </span>
            <span className="si-photo__line">This takes a few seconds.</span>
          </span>
        </div>
      );
    }
    const tooBig = photo.status === 'too_large' && here;
    const failed = (photo.status === 'unreadable' || photo.status === 'error' || photo.status === 'too_large') && here;
    return (
      <div ref={photoRowRef}>
        <button type="button" className="si-photo" data-state={failed ? 'unreadable' : 'idle'} onClick={() => fileRef.current?.click()}>
          <span className="si-photo__icon" aria-hidden="true">
            {failed ? <Info size={20} /> : <Camera size={20} />}
          </span>
          <span className="si-photo__text">
            <span className="si-photo__title">
              {tooBig ? 'That file is too big for us' : failed ? "We couldn't read that one clearly" : where === 'bill' ? 'Or add a photo of your bill' : 'Use a photo of your bill'}
            </span>
            <span className="si-photo__line">
              {tooBig
                ? TOO_BIG_LINE
                : failed
                ? draft.bill != null
                  ? 'Try another photo. Until then we use the amount you gave us.'
                  : 'Try another photo, or type the amount.'
                : 'An AI service reads the figures off it. You check them.'}
            </span>
          </span>
          {failed ? <span className="si-photo__again">Try again</span> : <ChevronRight className="si-photo__chev" size={16} aria-hidden="true" />}
        </button>
      </div>
    );
  };

  const kwhNow = kwhOpen ? Number(kwhText.replace(/[,\s]/g, '')) : NaN;
  /** "See my estimate" waits for something to price: an amount, or a business's yearly kWh. */
  const canSee = billNow != null || (Number.isFinite(kwhNow) && kwhNow >= 100);

  const amountField = (
    <div className="si-amount" data-invalid={billError ? 'nudge' : undefined}>
      <label htmlFor="si-bill" className="si-sr">
        Your bill in euro
      </label>
      <EuroInput
        id="si-bill"
        ref={billInputRef}
        value={draft.billText}
        invalid={false}
        placeholder="150"
        aria-describedby={billError ? 'si-bill-msg' : draft.per === '2months' && billNow != null ? 'si-bill-per' : undefined}
        onChange={(e) => {
          update({ billText: e.target.value.replace(/[^\d.,€\s]/g, '').slice(0, 9) });
          if (billError) setBillError(null);
        }}
      />
      <fieldset className="si-per">
        <legend className="si-sr">How often does the bill come?</legend>
        {(
          [
            { v: 'month' as const, t: 'a month', a: 'a month' },
            { v: '2months' as const, t: '2 months', a: 'every 2 months' },
          ]
        ).map((o) => (
          <label key={o.v} data-checked={draft.per === o.v ? 'true' : 'false'}>
            <input type="radio" name="si-per" value={o.v} checked={draft.per === o.v} onChange={() => update({ per: o.v })} aria-label={o.a} />
            <span aria-hidden="true">{o.t}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );

  const billLeft = (
    <form className="si-screen-in si-screen" onSubmit={onBillSubmit} noValidate>
      {resumeRow}
      {carryNote}
      {/* Stage 1 (Cal: "never repeat a question already answered"): when the
          door already said home or business (the analyser's own switch, a
          business page), say so in one quiet line instead of asking again.
          "Change" brings the switch back. */}
      {draft.segmentProv === 'from_page' && !segAskAgain ? (
        <p className="si-hint si-seg-known" data-seg-known="">
          {isBiz ? 'For your business.' : 'For your home.'}{' '}
          <button type="button" className="si-inline" onClick={() => setSegAskAgain(true)}>
            Change
          </button>
        </p>
      ) : (
      <fieldset className="si-pillswitch" role="radiogroup" aria-label="Is this for your home or a business?">
        <legend className="si-sr">Is this for your home or a business?</legend>
        {(
          [
            { v: 'domestic' as Segment, icon: <House size={16} aria-hidden="true" />, t: 'Home' },
            { v: 'commercial' as Segment, icon: <Building2 size={16} aria-hidden="true" />, t: 'Business' },
          ]
        ).map((o) => (
          <label key={o.v} data-checked={seg === o.v ? 'true' : 'false'}>
            <input type="radio" name="si-seg-switch" value={o.v} checked={seg === o.v} onChange={() => chooseSegment(o.v)} />
            {o.icon}
            <span>{o.t}</span>
          </label>
        ))}
        <span className="si-pillswitch__thumb" aria-hidden="true" data-at={isBiz ? '1' : '0'} />
      </fieldset>
      )}
      <h1 className="si-title" ref={h1Ref} tabIndex={-1} id="si-bill-q">
        {isBiz ? 'Roughly what does the business spend on electricity?' : "Roughly what's your electricity bill?"}
      </h1>
      <p className="si-hint">{isBiz ? "A rough figure is fine. It's the total on a recent bill for the premises." : "A rough figure is fine. It's the total on the front of your bill."}</p>
      {isBiz && ndmgDoubledLive() ? (
        <p className="si-help" data-ndmg="">
          {ndmgDoubledLine()}
        </p>
      ) : null}
      <div className="si-group">
        {amountField}
        {draft.per === '2months' && billNow != null && !billError ? (
          <p className="si-help" id="si-bill-per">
            <span {...prov('you_told_us')}>{eur(billNow)}</span> every 2 months, so <span {...prov('you_told_us')}>{eur(billNow / 2)}</span> a month.
          </p>
        ) : null}
        {billError ? (
          <p className="si-help si-help--nudge" id="si-bill-msg" role="status">
            {billError}
          </p>
        ) : null}
      </div>
      <div className="si-group">
        <p className="si-group-label" id="si-chips-label">
          Or pick the closest
        </p>
        <div className="si-chips" role="group" aria-labelledby="si-chips-label">
          {chips.map((m, i) => {
            const a = m * perFactor(draft.per);
            return (
              <button
                key={m}
                type="button"
                className="si-chip"
                data-selected={billNow === a ? 'true' : 'false'}
                aria-pressed={billNow === a}
                aria-label={`About ${eur(a)}${i === chips.length - 1 ? ' or more' : ''} ${draft.per === '2months' ? 'every 2 months' : 'a month'}`}
                onClick={() => onChip(a)}
              >
                {eur(a)}
                {i === chips.length - 1 ? '+' : ''}
              </button>
            );
          })}
        </div>
        {isBiz ? (
          <div className="si-mt-8">
            <button type="button" className="si-btn--quiet" aria-expanded={kwhOpen} onClick={() => setKwhOpen((o) => !o)}>
              I know our yearly kWh <ChevronDown size={16} aria-hidden="true" style={{ transform: kwhOpen ? 'rotate(180deg)' : undefined }} />
            </button>
            <Collapse open={kwhOpen}>
              <div style={{ paddingTop: 8 }}>
                <Field id="si-kwh" label="Yearly use in kWh" hint="It's on the annual statement.">
                  <TextInput id="si-kwh" inputMode="numeric" enterKeyHint="go" value={kwhText} onChange={(e) => setKwhText(e.target.value.replace(/[^\d,\s]/g, ''))} />
                </Field>
              </div>
            </Collapse>
          </div>
        ) : null}
      </div>
      {/* Just failed a read on the analyser: the photo row is not offered again here. */}
      {(readerOn || readerPending) && !(draft.carry && carryWhy[draft.carry.from]) ? (
        <div className="si-group" style={readerPending ? { visibility: 'hidden' } : undefined} aria-hidden={readerPending ? 'true' : undefined}>
          {photoRow('bill', readerPending)}
        </div>
      ) : null}
      {fileInput}
      <div className="si-actions" ref={actionsRef}>
        <div className="si-actions__inner">
          {/* Cal, 17 Nov 2026: the estimate is the sell, so there is no call-only "Skip the bill". A rough figure or a chip gets anyone an estimate. */}
          <PrimaryButton label="See my estimate" arrow={false} offline={!online} offlineLabel="Offline" disabled={!canSee} />
        </div>
      </div>
      {wide ? cookieLine : null}
    </form>
  );

  /* ── The estimate: one hero, a receipt of three, one line, one link ── */

  const supplierChosen = draft.supplier && config?.estimate.suppliers.find((s) => s.name === draft.supplier);
  const monthly = monthlyBill(draft);
  const fromPhoto = !!draft.billRead;
  const rateProv: ProvTag = fromPhoto && draft.billRead?.unitRateEur ? 'from_your_bill' : supplierChosen ? 'you_told_us' : 'assumed';
  const billProv: ProvTag = fromPhoto ? 'from_your_bill' : 'you_told_us';
  const pkg = draft.pkg ? PACKAGES[draft.pkg.toLowerCase()] : undefined;

  const tagEl = (p: ProvTag) => (
    <span className="si-tag" data-prov-tag={p}>
      {TAG_TEXT[p]}
    </span>
  );

  const provRows: { name: string; value: ReactNode; tag: ProvTag; prov: ProvTag }[] = figures
    ? [
        {
          name: 'Home or business',
          value: isBiz ? 'For your business' : 'For your home',
          tag: draft.segmentProv === 'from_page' ? 'from_page' : draft.segmentProv === 'assumed' ? 'assumed' : 'you_told_us',
          prov: draft.segmentProv === 'from_page' ? 'from_page' : draft.segmentProv === 'assumed' ? 'assumed' : 'you_told_us',
        },
        ...(draft.bill != null
          ? [{ name: 'Your bill', value: draft.per === '2months' ? `${eur(draft.bill)} every 2 months (${eur(monthly ?? 0)} a month)` : `${eur(draft.bill)} a month`, tag: billProv, prov: billProv }]
          : []),
        {
          name: 'Yearly use',
          value:
            draft.annualKwh != null
              ? `${num(figures.annualKwh)} kWh`
              : `About ${num(figures.annualKwh)} kWh, worked out from your ${draft.per === '2months' && draft.bill != null ? `${eur(draft.bill)} every 2 months` : `${eur(monthly ?? 0)} a month`}`,
          tag: billProv,
          prov: billProv,
        },
        { name: 'Unit rate', value: `${cents(figures.unitRateEur)} a unit${supplierChosen ? `, ${supplierChosen.name}` : ''}`, tag: rateProv, prov: rateProv },
        { name: 'Export rate', value: `${cents(figures.exportRateEur)} for each unit you send back`, tag: 'assumed', prov: 'assumed' },
        {
          name: 'Daytime use',
          value: draft.billRead?.dayKwh ? 'Your own day and night split' : isBiz ? 'A typical business, mostly in daylight' : "A typical home's share in daylight hours",
          tag: draft.billRead?.dayKwh ? 'from_your_bill' : 'assumed',
          prov: draft.billRead?.dayKwh ? 'from_your_bill' : 'assumed',
        },
        ...(isBiz
          ? [
              // NDMG truths (audit 36): "up to", the lower of the table or 45%
              // of the cost, the enhanced rates' 6 July 2027 deadline, 13.5% VAT.
              { name: 'Grant', value: 'Non-Domestic Microgeneration Grant (NDMG), up to the lower of its table amount or 45% of the cost, at the enhanced rates for applications made by 6 July 2027', tag: 'assumed' as ProvTag, prov: 'assumed' as ProvTag },
              { name: 'VAT', value: '13.5% VAT on business solar', tag: 'assumed' as ProvTag, prov: 'assumed' as ProvTag },
              { name: 'Price', value: 'Worked out with you after the call, in your proposal', tag: 'assumed' as ProvTag, prov: 'assumed' as ProvTag },
            ]
          : [
              { name: 'System size', value: `We start at ${kwp(config?.estimate.minKwp ?? 4)}`, tag: 'assumed' as ProvTag, prov: 'assumed' as ProvTag },
              { name: 'Grant', value: `${eur(figures.grantEur)} SEAI grant`, tag: 'assumed' as ProvTag, prov: 'assumed' as ProvTag },
              { name: 'VAT', value: '0% VAT on home solar panels', tag: 'assumed' as ProvTag, prov: 'assumed' as ProvTag },
            ]),
      ]
    : [];

  type Fig = NonNullable<typeof figures>;

  /** The hero and the receipt. `live` is the Screen 1 desktop preview: no link, no tags. */
  const heroAndReceipt = (f: Fig, opts: { live?: boolean } = {}) => (
    <div className="si-est__body si-reveal" key={opts.live ? `live-${f.annualSavingEur}` : (qKey ?? 'q')}>
      <div className="si-hero">
        <p className="si-hero__pre">About</p>
        <p className="si-hero__fig">
          <b {...prov('estimate')} aria-describedby={opts.live ? undefined : 'si-hero-per si-prov-line'}>
            {eur(f.annualSavingEur)}
          </b>
        </p>
        <p className="si-hero__per" id={opts.live ? undefined : 'si-hero-per'}>
          a year, off {isBiz ? 'the' : 'your'} bill and from the power you send back
        </p>
      </div>
      <dl className="si-receipt">
        {isBiz ? (
          <>
            <div className="si-receipt__row">
              <dt>System, about</dt>
              <dd {...prov('estimate')}>{kwp(f.kwp)}</dd>
            </div>
            <div className="si-receipt__row">
              <dt>NDMG grant, up to</dt>
              <dd {...prov('estimate')}>{eur(f.grantEur)}</dd>
            </div>
            <div className="si-receipt__row">
              <dt>Your price</dt>
              <dd className="si-receipt__words">In your proposal</dd>
            </div>
          </>
        ) : (
          <>
            <div className="si-receipt__row">
              <dt>
                After your <span {...prov('estimate')}>{eur(f.grantEur)}</span> SEAI grant
              </dt>
              <dd {...prov('estimate')}>{f.netCostEur != null ? eur(f.netCostEur) : ''}</dd>
            </div>
            <div className="si-receipt__row">
              <dt>Pays back in about</dt>
              <dd {...prov('estimate')}>{f.paybackYears != null ? years(f.paybackYears) : ''}</dd>
            </div>
            <div className="si-receipt__row">
              <dt>{f.sizedAtMinimum ? 'Our smallest system' : 'System sized to your bill'}</dt>
              <dd {...prov('estimate')}>{kwp(f.kwp)}</dd>
            </div>
            {/* Stage 1, the 20-year thread: the same quote's own horizon
                figure, beside the first-year saving, so the result reads
                over the life of the panels. No new maths on the site. */}
            {f.annualSavingEur > 0 ? (
              <div className="si-receipt__row" data-horizon="">
                <dt>
                  Over <span {...prov('settings')}>{f.horizonYears} years</span>, at today&apos;s prices
                </dt>
                <dd {...prov('estimate')}>{eur(lifetimeSavingsAtTodaysPricesEur(f.annualSavingEur, f.horizonYears))}</dd>
              </div>
            ) : null}
          </>
        )}
      </dl>
    </div>
  );

  const basisShort = figures ? (
    <>
      {fromPhoto ? (
        'From your bill.'
      ) : draft.annualKwh != null ? (
        <>
          From the <span {...prov('you_told_us')}>{num(draft.annualKwh)} kWh</span> a year you told us.
        </>
      ) : draft.per === '2months' && draft.bill != null ? (
        <>
          From the <span {...prov('you_told_us')}>{eur(draft.bill)}</span> every 2 months you told us.
        </>
      ) : (
        <>
          From the <span {...prov('you_told_us')}>{eur(monthly ?? 0)}</span> a month you told us.
        </>
      )}{' '}
      {rough ? 'Rough estimate, not a quote.' : isBiz ? 'Indicative, not a quote.' : 'Close estimate, not a quote.'}
    </>
  ) : null;

  const selfPct = figures && figures.annualSavingEur > 0 ? Math.round((figures.selfUseSavingEur / figures.annualSavingEur) * 100) : 50;

  /**
   * "How we worked this out": a bottom sheet under 1024, a disclosure in the
   * lane from 1024 (the bill photo path). On the typed path its two halves are
   * the two amber panels (howBody, closerBody), word for word.
   */
  const howBody = figures ? (
    <>
      {isBiz ? (
        <p className="si-how__lead">
          The NDMG pays up to the lower of its table amount or 45% of the cost. These enhanced rates are for applications made by 6 July 2027. Business solar
          carries 13.5% VAT. We work out the price with you after the call.
        </p>
      ) : null}
      <div className="si-how__split">
        <div className="si-partsbar" aria-hidden="true">
          <span className="si-partsbar__self" style={{ width: `${selfPct}%` }} />
          <span className="si-partsbar__export" style={{ width: `${100 - selfPct}%` }} />
        </div>
        <p>
          <span className="si-parts__key si-partsbar__self" aria-hidden="true" />
          <b {...prov('estimate')}>{eur(figures.selfUseSavingEur)}</b> off {isBiz ? 'the' : 'your'} bill
        </p>
        <p>
          <span className="si-parts__key si-partsbar__export" aria-hidden="true" />
          <b {...prov('estimate')}>{eur(figures.exportIncomeEur)}</b> for the power you send back at <span {...prov('assumed')}>{cents(figures.exportRateEur)}</span>
        </p>
      </div>
      {!isBiz && figures.annualSavingEur > 0 ? (
        <p className="si-how__line">
          Over <span {...prov('settings')}>{figures.horizonYears} years</span>, about{' '}
          <b {...prov('estimate')}>{eur(lifetimeSavingsAtTodaysPricesEur(figures.annualSavingEur, figures.horizonYears))}</b>. That holds electricity at
          today&apos;s prices and lets the panels lose <span {...prov('assumed')}>0.5%</span> of their output a year. If prices rise, you save more.
        </p>
      ) : null}
      {!isBiz && figures.sizedAtMinimum ? (
        <p className="si-how__line">
          We start at <b {...prov('assumed')}>{kwp(config?.estimate.minKwp ?? 4)}</b>. That&apos;s what your figures use.
        </p>
      ) : null}
      {/* Stage 1 (Cal: "clarify the 4 kWp starting assumption versus the
          recommendation"): the floor and the size we suggest are different
          numbers, so say which is which. */}
      {!isBiz && !figures.sizedAtMinimum ? (
        <p className="si-how__line">
          Every home starts at <b {...prov('assumed')}>{kwp(config?.estimate.minKwp ?? 4)}</b>, the smallest system we fit. Your bill points to{' '}
          <b {...prov('estimate')}>{kwp(figures.kwp)}</b>, so that is the size these figures use. We confirm it on the call.
        </p>
      ) : null}
      {pkg && !isBiz && pkg.kwp !== figures.kwp ? (
        <p className="si-how__line">
          You were looking at the <b {...prov('from_page')}>{pkg.name} ({kwp(pkg.kwp)})</b>. For your bill we&apos;d suggest <b {...prov('estimate')}>{kwp(figures.kwp)}</b>. We
          can talk through both on the call.
        </p>
      ) : null}
      <p className="si-group-label si-how__h">What we used</p>
      <div className="si-prov">
        {provRows.map((r) => (
          <div className="si-prov__row" key={r.name}>
            <div>
              <span className="si-prov__name">{r.name}</span>
              <span className="si-prov__value" {...prov(r.prov)}>
                {r.value}
              </span>
            </div>
            {tagEl(r.tag)}
          </div>
        ))}
      </div>
    </>
  ) : null;

  const closerBody = (photoSlot: ReactNode) => (
    <>
      {!isBiz && config ? (
        <fieldset>
          <legend className="si-small">Who&apos;s your supplier?</legend>
          <div className="si-chips si-chips--2 si-mt-8">
            {config.estimate.suppliers.map((s) => (
              <button key={s.name} type="button" className="si-chip si-chip--name" aria-pressed={draft.supplier === s.name} onClick={() => pickSupplier(s.name)}>
                {s.name}
              </button>
            ))}
            <button type="button" className="si-chip si-chip--name" aria-pressed={!draft.supplier} onClick={() => pickSupplier(null)}>
              Not sure
            </button>
          </div>
        </fieldset>
      ) : null}
      <div className="si-mt-24">
        <Field id="si-sharp-kwh" label={isBiz ? 'I know our yearly kWh' : 'I know my yearly kWh'} hint="It's on your annual statement, or in your supplier's app." error={sharpKwhError}>
          <div className="si-inline-field">
            <TextInput
              id="si-sharp-kwh"
              inputMode="numeric"
              enterKeyHint="go"
              value={sharpKwh}
              invalid={!!sharpKwhError}
              aria-describedby={sharpKwhError ? 'si-sharp-kwh-error' : undefined}
              onChange={(e) => setSharpKwh(e.target.value.replace(/[^\d,\s]/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  applyKwh();
                }
              }}
            />
            <button type="button" className="si-btn si-btn--secondary" onClick={applyKwh}>
              Use this
            </button>
          </div>
        </Field>
      </div>
      {photoSlot}
      <p className="si-how__line si-mt-16">Panels only. Ask about a battery on the call.</p>
    </>
  );

  const sheetBody = figures ? (
    <div className="si-how">
      {howBody}
      <p className="si-group-label si-how__h">Make it more accurate</p>
      {closerBody(readerOn ? <div className="si-mt-16">{photoRow('time')}</div> : null)}
    </div>
  ) : null;

  const howLink = figures ? (
    <button type="button" className="si-btn--quiet si-how-link" aria-expanded={sheetOpen} aria-controls={wide ? 'si-how' : 'si-sheet'} onClick={openSheet}>
      {wide && sheetOpen ? 'Hide how we worked this out' : 'How we worked this out'}
      <ChevronRight size={16} aria-hidden="true" style={{ transform: wide && sheetOpen ? 'rotate(90deg)' : undefined }} />
    </button>
  ) : null;

  // The estimate is the screen's heading on its own step (and beside the ask with no bill); beside the form on "Your call", the ask is.
  const estFirst = step === 'time';
  const EstH = estFirst ? 'h1' : 'h2';
  const estRef = estFirst ? h1Ref : undefined;
  const minSys = config?.estimate.minSystem;
  const noBillBlock = (
    <div className="si-est">
      <EstH className="si-title" ref={estRef} tabIndex={-1}>
        No bill, no problem.
      </EstH>
      <p className="si-hint">{isBiz ? 'We size it with you on the call.' : 'We work it out with you on the call.'}</p>
      {!isBiz && minSys ? (
        <dl className="si-receipt si-mt-32">
          <div className="si-receipt__row">
            <dt>Our smallest home system</dt>
            <dd {...prov('settings')}>{kwp(minSys.kwp)}</dd>
          </div>
          <div className="si-receipt__row">
            <dt>
              After your <span {...prov('settings')}>{eur(minSys.grantEur)}</span> SEAI grant
            </dt>
            <dd {...prov('settings')}>{eur(minSys.netCostEur)}</dd>
          </div>
        </dl>
      ) : null}
      <button type="button" className="si-btn--quiet si-mt-16" onClick={addMyBill}>
        Add my bill to see my saving <ChevronRight size={16} aria-hidden="true" />
      </button>
    </div>
  );

  const estimateLoading = (
    <div className="si-est__loading" aria-busy="true">
      <p className="si-caption">Working out your figures</p>
      <div className="si-est__body">
        <div className="si-hero">
          <span className="si-skel" style={{ height: 20, width: 56, marginTop: 8 }} />
          <span className="si-skel si-skel--hero" />
          <span className="si-skel" style={{ height: 20, width: '60%', marginTop: 8 }} />
        </div>
        <div className="si-receipt si-receipt--skel" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div className="si-receipt__row" key={i}>
              <span className="si-skel" style={{ height: 16, width: '46%' }} />
              <span className="si-skel" style={{ height: 18, width: 64 }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );

  const estimateHead = (
    <div className="si-est__head">
      <EstH className="si-est__title" ref={estRef} tabIndex={-1}>
        Your estimate
      </EstH>
      <span className="si-tag">{rough ? 'Rough estimate' : isBiz ? 'Indicative estimate' : 'Close estimate'}</span>
      {updatedFlash ? (
        <span className="si-updated">
          <Check size={14} aria-hidden="true" /> Updated
        </span>
      ) : null}
    </div>
  );

  const estimateMain = !hasBasis ? (
    noBillBlock
  ) : quoteStatus === 'error' || (configFailed && !figures) ? (
    <div className="si-est">
      {estimateHead}
      <p className="si-est__down">We can&apos;t work out your figures this second.</p>
      <p className="si-hint">You can still send your details, and your full estimate follows by email.</p>
    </div>
  ) : figures ? (
    <div className="si-est">
      {estimateHead}
      {heroAndReceipt(figures)}
      {merged ? (
        <p className="si-split" data-split="">
          <b {...prov('estimate')}>{eur(figures.selfUseSavingEur)}</b> off {isBiz ? 'the' : 'your'} bill + <b {...prov('estimate')}>{eur(figures.exportIncomeEur)}</b> for what you send back at{' '}
          <span {...prov('assumed')}>{cents(figures.exportRateEur)}</span>
        </p>
      ) : null}
      <p className="si-prov-line" id="si-prov-line">
        {basisShort}
      </p>
      {rough ? (
        <p className="si-hint" data-rough-estimate="">
          A rough estimate from your bill amount. Your full estimate checks it against your roof and when you use power.
        </p>
      ) : null}
      {merged ? null : howLink}
      {wide && !merged ? (
        <Collapse open={sheetOpen} id="si-how">
          {sheetBody}
          <button type="button" className="si-btn si-btn--secondary si-btn--sm si-mt-16" onClick={closeSheet}>
            Done
          </button>
        </Collapse>
      ) : null}
    </div>
  ) : (
    <div className="si-est">
      {estimateHead}
      {estimateLoading}
    </div>
  );

  /*
   * What the number rests on, what the call adds, and why the battery waits
   * for the call (Cal, 16 Nov 2026). Every figure here is the quote's own or
   * from solar-data.ts, so it can never disagree with the hero above it.
   */
  const dayShare = quote?.assumptions.find((a) => a.field === 'daytimeShare')?.value;
  const dayPct = typeof dayShare === 'number' && dayShare > 0 && dayShare < 1 ? Math.round(dayShare * 100) : null;
  // The roof's yield as the quote used it (AISolar's maths has authority); solar-data's figure only when the quote has no months.
  const genYear = figures?.monthlyGeneration?.reduce((a, b) => a + b, 0) ?? 0;
  const yieldPerKwp = figures && genYear > 0 && figures.kwp > 0 ? Math.round(genYear / figures.kwp / 10) * 10 : SOLAR_DATA.system.generationPerKwp;
  const basisList =
    figures ? (
      <>
        <p className="si-group-label si-basis__h">What your number is based on</p>
        <ul className="si-basis__list">
          <li>
            {typed ? (
              draft.bill != null ? (
                <>
                  The <b {...prov('you_told_us')}>{draft.per === '2months' ? `${eur(draft.bill)} every 2 months` : `${eur(draft.bill)} a month`}</b> you gave us, about{' '}
                  <b {...prov('estimate')}>{num(figures.annualKwh)} kWh</b> a year.
                </>
              ) : (
                <>
                  The <b {...prov('you_told_us')}>{num(figures.annualKwh)} kWh</b> a year you gave us.
                </>
              )
            ) : (
              <>
                Your bill as we read it, about <b {...prov('estimate')}>{num(figures.annualKwh)} kWh</b> a year.
              </>
            )}
          </li>
          {!draft.billRead?.dayKwh ? (
            <li>
              {isBiz ? 'A typical business day' : "A typical Irish home's day"}
              {dayPct ? (
                <>
                  , with about <b {...prov('assumed')}>{dayPct}%</b> of your power used in daylight
                </>
              ) : null}
              .
            </li>
          ) : null}
          <li>
            A good south-facing roof, making about <b {...prov('assumed')}>{num(yieldPerKwp)} kWh</b> a year for each kWp of panels.
          </li>
          <li>Panels only. No battery in the price or the saving.</li>
        </ul>
      </>
    ) : null;
  const basisCall = (
    <>
      <p className="si-group-label si-basis__h">What the call adds</p>
      <p className="si-basis__p">
        A member of the team goes through your figures with you. If you want to go ahead, a site survey checks your roof, your meter and any shading, then you get a fixed price.
      </p>
    </>
  );
  const basisBattery = !isBiz ? (
    <>
      <p className="si-group-label si-basis__h">Why the battery is left out</p>
      <p className="si-basis__p">
        A battery only pays when it&apos;s sized to how and when you use power, and {typed ? 'a bill amount' : 'a bill'} can&apos;t show that. So on the call we ask a few questions first, then talk you
        through battery options and the <b {...prov('assumed')}>{SOLAR_DATA.batteryGrant.label}</b> SEAI battery grant.
      </p>
    </>
  ) : null;
  // The read path keeps it as one block under the estimate; on the typed path its parts live inside the two toggles.
  const basisPanel =
    figures ? (
      <div className="si-basis" data-basis={typed ? 'typed' : 'read'}>
        {basisList}
        {basisCall}
        {basisBattery}
      </div>
    ) : null;

  /*
   * Typed path only: a good estimate stands, the bill makes it sharper.
   * On by default since 18 Nov 2026, when the live reader was proven working
   * again. NEXT_PUBLIC_TYPED_ADD_BILL=0 in Vercel is the kill switch: on
   * 16 Nov the reader answered "offline" to every upload, and we never invite
   * someone into a dead end. It also hides itself whenever the reader is off. Never blocks: the primary stays
   * "Send my estimate".
   */
  const addBillOn = process.env.NEXT_PUBLIC_TYPED_ADD_BILL !== '0' && readerOn && typed && emailable && !isBiz && !!figures && !rough;
  const addBillBusy = photo.where === 'time' && photo.status !== 'idle';
  const addBill = addBillOn ? (
    <div className="si-addbill" data-add-bill="">
      <p className="si-small">A good estimate from the amount you typed. Have your bill to hand? Add it before we send this for a more accurate estimate.</p>
      {addBillBusy ? (
        <div className="si-mt-12">{photoRow('time')}</div>
      ) : (
        <button type="button" className="si-btn si-btn--secondary si-mt-12" onClick={addBillForSharper}>
          <Camera size={18} aria-hidden="true" /> Add my bill for a more accurate estimate
        </button>
      )}
    </div>
  ) : null;

  /**
   * Typed "Your estimate": two quiet disclosure rows under the estimate (Cal,
   * 17 Nov 2026: "subtlety", and everything below inside the toggles). Each row
   * opens in place, so its panel sits directly under its own label.
   */
  const typedMore =
    merged && figures ? (
      <div className="si-more">
        {(
          [
            [
              'how',
              'See how we worked this out',
              <>
                <div className="si-how">{howBody}</div>
                <div className="si-basis si-basis--in">{basisList}</div>
                {basisBattery ? <div className="si-basis si-basis--in">{basisBattery}</div> : null}
              </>,
            ],
            [
              'closer',
              'Make it more accurate',
              <>
                <div className="si-how">{closerBody(addBill)}</div>
                <div className="si-basis si-basis--in">{basisCall}</div>
              </>,
            ],
          ] as const
        ).map(([key, label, body]) => (
          <div className="si-xrow" data-xp={key} data-open={panels[key] ? 'true' : 'false'} key={key}>
            <button
              type="button"
              className="si-xrow__btn"
              id={`si-xr-${key}`}
              aria-controls={`si-xp-${key}`}
              aria-expanded={panels[key]}
              onClick={() => togglePanel(key)}
            >
              <span className="si-xrow__label">{label}</span>
              <ChevronDown size={16} strokeWidth={2.25} aria-hidden="true" className="si-xrow__chev" />
            </button>
            <Collapse open={panels[key]} id={`si-xp-${key}`}>
              <section className="si-xrow__panel" aria-labelledby={`si-xr-${key}`}>
                {body}
              </section>
            </Collapse>
          </div>
        ))}
      </div>
    ) : null;

  const nextLabel = 'Send my estimate';

  const timeLeft = (
    <div className="si-screen-in si-screen">
      {segTag}
      {estimateMain}
      {typedMore}
      {/* Typed: what the number rests on lives inside the two toggles. */}
      {merged ? null : basisPanel}
      {/* Phones and portrait tablets: the add-bill offer sits with the estimate; from 1024 it sits by the button. Typed: inside "Make it more accurate". */}
      {step === 'time' && !wide && !merged ? addBill : null}
      {fileInput}
      {/* Phones and portrait tablets: the estimate's one primary moves on to the ask. Typed: the form is on this screen. */}
      {merged ? null : (
      <div className="si-actions si-actions--phone" ref={step === 'time' ? actionsRef : undefined}>
        <div className="si-actions__inner">
          <PrimaryButton
            type="button"
            arrow={false}
            label={
              <span className="si-btn__in">
                {nextLabel} <ChevronRight size={18} aria-hidden="true" />
              </span>
            }
            onClick={() => go('details')}
          />
        </div>
      </div>
      )}
      {cookieLine}
    </div>
  );

  /* From 1024, the estimate step's right lane: what happens next, and the one button that moves on. */
  const estimateNext = (
    <div className="si-screen-in si-screen">
      <h2 className="si-lane-title">Your estimate, in your inbox</h2>
      <p className="si-sub">Your full estimate goes to your email. Then one of our team goes through the final details with you.</p>
      {addBill ? <div className="si-mt-24">{addBill}</div> : null}
      <div className="si-actions">
        <div className="si-actions__inner">
          <PrimaryButton
            type="button"
            arrow={false}
            label={
              <span className="si-btn__in">
                {nextLabel} <ChevronRight size={18} aria-hidden="true" />
              </span>
            }
            onClick={() => go('details')}
          />
        </div>
      </div>
      <footer className="si-lane-foot">{trustLine}</footer>
    </div>
  );

  /* ── The ask: name, mobile, email, a best time (CallAsk, shared with Road 1) ── */

  const det = draft.call;
  const carry = draft.carry;
  const br = draft.billRead;
  const callBill: CallBillRead | null = br
    ? {
        supplier: carry?.supplier ?? draft.supplier,
        periodStart: null,
        periodEnd: null,
        amountEur: draft.bill,
        period: draft.bill != null ? (draft.per === '2months' ? 'two_months' : 'month') : null,
        unitRateEur: br.unitRateEur,
        nightRateEur: null,
        standingChargeAnnualEur: br.standingChargeAnnualEur,
        periodKwh: null,
        dayKwh: br.dayKwh,
        nightKwh: br.nightKwh,
        annualKwh: draft.annualKwh,
      }
    : null;
  const phoneChip =
    !wide && figures && !merged ? (
      <span className="si-estchip">
        About <b {...prov('estimate')}>{eur(figures.annualSavingEur)}</b> a year
        {!isBiz && figures.netCostEur != null ? (
          <>
            <span aria-hidden="true"> · </span>
            <b {...prov('estimate')}>{eur(figures.netCostEur)}</b> after grant
          </>
        ) : null}
      </span>
    ) : null;

  /** AISolar attaches the PDF only when the estimate has a net cost and a payback (a business priced at the proposal has neither). */
  const pdfGoes = !!figures && figures.netCostEur != null && figures.paybackYears != null;
  /**
   * One heading and one line for every state (Cal, 17 Nov 2026: estimate
   * first, always). The PDF is named only when one really goes: a priced
   * quote (AISolar emails it) for a home with a net cost and a payback.
   */
  const headline = askHeadline({ estimate: emailable, rough: rough && !!figures, business: isBiz, typed: typed && !!figures, pdf: emailable && pdfGoes });
  const onSendAttempt = () =>
    track('typed_send_click', {
      method: draftRef.current.billMethod ?? 'kwh',
      rough,
      emailable,
      segment: seg,
      flow_id: draftRef.current.flowId,
    });
  /** `asH1`: the ask is the screen's heading (its own step, at every width). */
  const askBlock = (asH1: boolean) => (
    <div className="si-screen-in si-screen">
      {phoneChip}
      <CallAsk
        idPrefix="si"
        details={det}
        onDetails={updateCall}
        online={online}
        heading={headline.heading}
        headingLevel={asH1 ? 'h1' : 'h2'}
        headingRef={asH1 ? h1Ref : undefined}
        sub={headline.sub}
        ctx={{
          segment: seg || 'domestic',
          door: draft.door,
          road: 'intake',
          src: draft.src,
          pkg: draft.pkg,
          countyContext: draft.countyContext,
          flowId: draft.flowId,
          monthlyBill: monthlyBill(draft),
          annualKwh: draft.annualKwh,
          billPeriod: draft.bill != null ? (draft.per === '2months' ? 'two_months' : 'month') : null,
          supplier: draft.supplier,
          quoteToken: quote?.quoteToken ?? null,
          billRead: callBill,
          carry: carry ? { eircode: carry.eircode, mprn: carry.mprn, address: carry.address } : null,
          basis: !hasBasis ? 'none' : typed ? 'typed' : 'read',
        }}
        onSent={onCallSent}
        bestTime={!merged}
        onAttempt={merged ? onSendAttempt : undefined}
        bar={
          merged && !wide
            ? (button, extra) => (
                <div className="si-actions si-actions--send" ref={actionsRef} data-armed={sendArmed ? 'true' : 'false'}>
                  <div className="si-actions__inner">
                    {button}
                    {extra}
                  </div>
                </div>
              )
            : asH1
            ? (button, extra) => (
                <div className="si-actions" ref={actionsRef}>
                  <div className="si-actions__inner">
                    {button}
                    {extra}
                  </div>
                </div>
              )
            : undefined
        }
      />
    </div>
  );

  /* ── Confirmation ──────────────────────────────────────────────── */

  const doneLeft = (
    <div className="si-screen-in si-screen">
      <CallDone details={det} headingRef={h1Ref} headingLevel="h1" held={!!draft.result?.fallback} estimate={draft.callEstimate !== false} typed={typed} pdf={draft.callEstimate !== false && pdfGoes} business={isBiz} />
      <footer className="si-lane-foot si-lane-foot--left">{trustLine}</footer>
    </div>
  );
  const doneRight = (
    <div className="si-screen-in si-screen">
      <h2 className="si-lane-title">Your figures</h2>
      {figures ? (
        <div className="si-mt-24">{heroAndReceipt(figures, { live: true })}</div>
      ) : (
        <p className="si-sub si-mt-16">No bill yet. Your full estimate follows by email.</p>
      )}
      <footer className="si-lane-foot">
        <div className="si-only-phone">{trustLine}</div>
        {legalLine}
      </footer>
    </div>
  );

  /*
   * Screen 1's right lane (Cal, 17 Nov 2026): "the estimate is the sell". Three
   * steps, estimate first, the call a soft second, then why us. A business gets
   * a site survey, and its estimate carries no price, so no PDF is promised
   * (AISolar builds the PDF only when there is a net cost and a payback).
   */
  const NEXT_STEPS = isBiz
    ? ['Your full estimate sent to your inbox.', 'A site survey checks your roof, meter and board.', 'You get a fixed-price final proposal.']
    : ['Your full estimate and PDF breakdown sent to your inbox.', 'One of our team goes through the final details with you.', 'You then get a fixed-price final proposal on the call.'];
  const WHY_US = ['SEAI registered', 'RECI registered', '5-year workmanship warranty', '25-year panel warranty', 'We book your BER'];
  const billRight = (
    <div className="si-screen-in si-screen si-next" data-next="">
      <section className="si-next__block" aria-labelledby="si-next-then">
        <h2 className="si-next__h" id="si-next-then">
          How it works
        </h2>
        <ol className="si-steps">
          {NEXT_STEPS.map((t, i) => (
            <li key={t}>
              <span className="si-steps__n" aria-hidden="true">
                {i + 1}
              </span>
              <span className="si-steps__t">{t}</span>
            </li>
          ))}
        </ol>
      </section>
      <section className="si-next__block" aria-labelledby="si-next-why">
        <h2 className="si-next__h" id="si-next-why">
          Why Solar Ireland
        </h2>
        <ul className="si-why">
          {WHY_US.map((t) => (
            <li key={t}>
              <Check size={16} strokeWidth={2.5} aria-hidden="true" />
              <span>{t}</span>
            </li>
          ))}
        </ul>
      </section>
      {/* The cookie line arrives after mount. On phones it is the last thing on the page; from 1024 it ends the left lane. Either way nothing moves. */}
      {wide ? null : cookieLine}
    </div>
  );

  /* ── Assemble ──────────────────────────────────────────────────── */

  /*
   * Three steps at every width: your bill, your estimate, your call (Cal, 16
   * Nov 2026). From 1024 the estimate used to share one screen with the ask,
   * named "Your call" with "Your estimate" ticked off unseen, so a typed
   * amount looked like it skipped straight to the contact form. The estimate
   * is now its own step everywhere; from 1024 it stays in the left lane while
   * the ask takes the right, so nothing moves under the visitor.
   */
  /*
   * The typed path's pay-off (Cal, 17 Nov 2026): Your bill, then Your
   * estimate with the form beside it, then done. "Your bill" shows two steps
   * because a typed amount is the usual road; a bill photo or a skipped bill
   * keeps its three.
   */
  const twoSteps = step === 'bill' || step === 'segment' || (typed && (step === 'time' || step === 'done'));
  const progressLabels = twoSteps ? ['Your bill', 'Your estimate'] : ['Your bill', 'Your estimate', 'Your call'];
  const progressState: ('done' | 'current' | 'future')[] = twoSteps
    ? step === 'bill' || step === 'segment'
      ? ['current', 'future']
      : step === 'done' && !draft.result?.fallback
      ? ['done', 'done']
      : ['done', 'current']
    : step === 'time' && !askOnTime
    ? ['done', 'current', 'future']
    : step === 'done' && !draft.result?.fallback
    ? ['done', 'done', 'done']
    : ['done', 'done', 'current'];
  const headerName = askOnTime ? STEP_NAME.details : STEP_NAME[step];
  const counts = twoSteps ? STEP_COUNT_2 : STEP_COUNT;
  const headerCount = step === 'done' ? null : (askOnTime ? counts.details : counts[step]) ?? null;
  const showPhoneBack = depth > 1 && step !== 'done';

  let left: ReactNode;
  let right: ReactNode;
  if (step === 'bill' || step === 'segment') {
    left = billLeft;
    right = billRight;
  } else if (merged) {
    // Typed: the pay-off. The estimate on the left (first on phones), the form on the right (under it on phones).
    left = timeLeft;
    right = askBlock(false);
  } else if (step === 'time' && !askOnTime) {
    // Your estimate, its own step. From 1024 the right lane says what happens next and holds the one button.
    left = timeLeft;
    right = wide ? estimateNext : null;
  } else if (wide && (step === 'time' || step === 'details')) {
    // Your call, from 1024: the estimate and what it rests on stay in the left lane, the ask on the right.
    left = timeLeft;
    right = askBlock(step === 'details');
  } else if (step === 'details') {
    left = askBlock(true);
    right = null;
  } else {
    left = doneLeft;
    right = doneRight;
  }

  return (
    <div
      ref={rootRef}
      className={`si-intake ${variant === 'layer' ? 'si-layer' : 'si-page'}`}
      data-entering={variant === 'layer' ? 'true' : undefined}
      data-step={step}
      data-merged={merged ? 'true' : undefined}
      data-wide={wide ? 'true' : 'false'}
      data-segment={seg ?? 'unknown'}
      data-outcome={step === 'done' ? (draft.result?.fallback ? 'held' : 'call') : undefined}
      role={variant === 'layer' ? 'dialog' : undefined}
      aria-modal={variant === 'layer' ? 'true' : undefined}
      aria-label={variant === 'layer' ? 'Get your full solar estimate by email' : undefined}
      lang="en-IE"
    >
      <header className="si-header">
        <div className="si-header__bar">
          {showPhoneBack ? (
            <button type="button" className="si-icon-btn" onClick={back} aria-label="Back">
              <ChevronLeft size={22} aria-hidden="true" />
            </button>
          ) : (
            <a className="si-mark" href="/" aria-label="Solar Ireland Group home">
              <img src="/logo-sm.webp" alt="" width={28} height={32} />
            </a>
          )}
          <div className="si-header__centre" aria-hidden="true">
            <span className="si-header__step">{headerName}</span>
          </div>
          <div className="si-header__end">
            <button type="button" className="si-icon-btn" onClick={close} aria-label="Close">
              <X size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="si-header__desk">
          <div className="si-header__half si-header__half--left">
            <a className="si-mark" href="/">
              <img src="/logo-sm.webp" alt="" width={32} height={36} />
              <span className="si-mark__name">Solar Ireland Group</span>
            </a>
            {depth > 1 && step !== 'done' ? (
              <button type="button" className="si-header-link si-header-back" onClick={back}>
                <ChevronLeft size={16} aria-hidden="true" /> Back
              </button>
            ) : null}
          </div>
          <div className="si-header__half si-header__half--right">
            <button type="button" className="si-header-link" onClick={close}>
              Back to the site <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
        {(
          <ol className="si-progress" aria-label="Progress" data-n={progressLabels.length}>
            {progressLabels.map((l, i) => (
              <li key={l} data-state={progressState[i]} aria-current={progressState[i] === 'current' ? 'step' : undefined}>
                <span className="si-progress__dot" aria-hidden="true">
                  {progressState[i] === 'done' ? <Check size={12} strokeWidth={3} /> : i + 1}
                </span>
                <span className="si-progress__label">
                  {l}
                  <span className="si-sr">{progressState[i] === 'done' ? ', done' : progressState[i] === 'current' ? ', current step' : ''}</span>
                </span>
                <span className="si-progress__bar" aria-hidden="true" />
              </li>
            ))}
          </ol>
        )}
        <p className="si-sr">{headerCount ? `${headerName}, step ${headerCount}` : headerName}</p>
      </header>

      {!online || backOnline ? (
        <div className="si-offline" role="status" data-back={backOnline ? 'true' : 'false'}>
          {backOnline ? <Check size={16} aria-hidden="true" /> : <WifiOff size={16} aria-hidden="true" />}
          <span>{backOnline ? 'Back online.' : "You're offline. Your answers are safe on this page."}</span>
        </div>
      ) : null}

      <main className="si-main">
        <section className="si-lane si-lane--left" aria-label={step === 'time' ? 'Your estimate' : undefined}>
          <div className="si-col">{left}</div>
        </section>
        <section className="si-lane si-lane--right" aria-label={step === 'bill' ? 'What happens next' : step === 'done' ? 'Your estimate' : merged ? 'Your details' : step === 'time' && !askOnTime ? 'What happens next' : 'Your estimate'} hidden={right === null}>
          <div className="si-col">{right}</div>
        </section>
      </main>

      {sheetOpen && !wide && figures ? (
        <div className="si-sheet-wrap">
          <div className="si-scrim" onClick={closeSheet} aria-hidden="true" />
          <div className="si-sheet" id="si-sheet" role="dialog" aria-modal="true" aria-labelledby="si-sheet-title" ref={sheetRef}>
            <div className="si-sheet__grab" aria-hidden="true" />
            <div className="si-sheet__head">
              <h2 className="si-sheet__title" id="si-sheet-title" tabIndex={-1} data-sheet-title="">
                How we worked this out
              </h2>
              <button type="button" className="si-icon-btn" onClick={closeSheet} aria-label="Close">
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <div className="si-sheet__body">
              {updatedFlash ? (
                <p className="si-updated si-mb-12">
                  <Check size={14} aria-hidden="true" /> Updated: about <b {...prov('estimate')}>{eur(figures.annualSavingEur)}</b> a year
                </p>
              ) : null}
              {sheetBody}
              <button type="button" className="si-btn si-btn--secondary si-mt-24" onClick={closeSheet}>
                Done
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="si-sr" aria-live="polite" role="status">
        {announce}
      </div>
    </div>
  );
}
