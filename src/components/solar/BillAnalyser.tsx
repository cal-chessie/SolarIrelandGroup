'use client';

/**
 * Cal's Bill Analyser, rebuilt for the call funnel (4 Nov 2026).
 *
 * Road 1 of two. Upload a bill, we read it, we show what it says, one thing
 * they did not know, one saving (AISolar's figure, the same quote the manual
 * side shows), then name, mobile, email and "Send my savings". Built to
 * INTAKE/design/analyser-cro-spec.md under CALL-FUNNEL-PLAN.md (and Cal's
 * answers there, which win), in the Apple intake's visual language.
 *
 * The rules this file keeps:
 *   - Every figure on screen is read off the bill (and says so), worked out
 *     from the bill (and says so), or from AISolar's quote. Nothing else.
 *   - The reveal and the saving are never gated. Nothing is asked first.
 *   - Every failure has its own words and lands on the manual side carrying
 *     whatever was read. No dead ends, no grey button without a reason.
 *   - No Eircode field. An Eircode read off the bill rides on the call.
 *   - CSS keyframes only (src/lib/motion.tsx ignores object animates), off
 *     under reduced motion.
 */
// The whole intake sheet, as route CSS (homeIslands imports it too, so it is
// inlined in the HTML): see the note above `analysersInView`.
import '@/components/intake/intake.css';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Camera, ChevronRight, FileText, Info, Keyboard, RotateCcw, Upload } from 'lucide-react';
import type { AnalyserFailure, AnalyserRead, AnalyserResponse, CallBillRead, IntakeConfig, Quote, QuoteRequestItem, Segment, SubmitResponse } from '@/lib/intake/contract';
import { cents, eur, kwp, num, years } from '@/lib/intake/format';
import { intakeHref, openIntake } from '@/lib/intake/open';
import { trackEvent } from '@/lib/analytics';
import { funnel } from '@/lib/intake/funnel';
import { ndmgDoubledLive, SOLAR_DATA } from '@/lib/solar-data';
import { lifetimeSavingsAtTodaysPricesEur } from '@/lib/estimate';
import { getConfig, getQuotes } from '@/components/intake/api';
import { MAX_UPLOAD_BYTES, TOO_BIG_LINE } from '@/lib/intake/upload';
import { BILL_PHOTO_COPY, isBillFile, isPdf, MAX_BILL_PHOTOS, MAX_BILL_TOTAL, photoId, shrinkBillPhoto, totalBytes, type BillPhoto } from '@/lib/intake/billPhotos';
import { BillPhotoTray } from '@/components/intake/BillPhotoTray';
import { askHeadline, CallAsk, CallDone, callDoneCopy, EMPTY_CALL, type CallDetails } from '@/components/intake/CallAsk';
import { Spinner } from '@/components/intake/ui';
import { CARRY_KEY, type AnalyserCarry } from '@/components/intake/carry';
import type { BillRead } from '@/lib/analyser/read';

type Phase = 'door' | 'tips' | 'gather' | 'reading' | 'reveal' | 'failed' | 'done';
type Failure = { reason: AnalyserFailure; partial: Partial<AnalyserRead> | null };

// Under Vercel's 4.5 MB body limit (M9): checked here, before a byte is sent.
const MAX_BYTES = MAX_UPLOAD_BYTES;
const TIPS_KEY = 'si-camera-tips-seen';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function track(event: string, properties: Record<string, string | number | boolean | null | undefined> = {}) {
  try {
    trackEvent({ event, properties });
  } catch {
    /* analytics never breaks the analyser */
  }
}

function flowId(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** "12 Aug to 10 Oct 2026" from two ISO days. */
function periodLabel(a: string | null, b: string | null): string | null {
  if (!a || !b) return null;
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return `${da} ${MONTHS[ma - 1]}${ya !== yb ? ` ${ya}` : ''} to ${db} ${MONTHS[mb - 1]} ${yb}`;
}

/** Upload with real progress (fetch cannot report it). */
function upload(files: File[], onProgress: (p: number) => void, onSent: () => void): Promise<{ status: number; data: AnalyserResponse | null }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/analyse-bill');
    xhr.timeout = 55_000;
    xhr.responseType = 'json';
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.upload.onload = () => onSent();
    xhr.onload = () => resolve({ status: xhr.status, data: (xhr.response as AnalyserResponse | null) ?? null });
    xhr.onerror = () => resolve({ status: 0, data: null });
    xhr.ontimeout = () => resolve({ status: 504, data: { ok: false, reason: 'timeout' } });
    const form = new FormData();
    // Every photo under the one field name, first photo first (src/lib/intake/billFiles.ts).
    for (const f of files) form.append('bill', f);
    xhr.send(form);
  });
}

const FAIL_COPY: Record<AnalyserFailure, { title: string; line: string }> = {
  offline: { title: 'Our bill reader is having a rest.', line: 'Three quick questions get you the same estimate.' },
  unreadable: { title: "We couldn't read that one clearly.", line: 'It happens with photos taken at an angle or in low light.' },
  not_bill: { title: "That doesn't look like an electricity bill.", line: "We need the one with your units (kWh) on it. Gas bills won't work." },
  too_big: { title: 'That file is too big for us.', line: TOO_BIG_LINE },
  wrong_type: { title: "We can't open that type of file.", line: 'A photo, a screenshot or a PDF works.' },
  timeout: { title: 'This is taking longer than it should.', line: 'Your bill may be very long. Try a photo of just the page with your units.' },
  rate_limited: { title: 'Give us a minute.', line: "You've sent a few bills quickly. Try again shortly, or answer 3 questions now." },
};

/*
 * 14 Nov 2026 (Cal on his iPhone: "fits on the screen, then jumps back to the
 * old way"): the door used to rest on analyser-door.css, a copied subset of
 * intake.css, and the full 64 KB sheet was fetched on the first tap, focus or
 * hover and appended after every other stylesheet. A second sheet arriving
 * mid-visit re-orders the cascade: its rules now beat home.css and
 * globals.css where they used to lose (measured: the privacy line under the
 * door grows 95 to 114px at 768 wide the moment it lands). intake.css is now
 * route CSS from the first paint, so nothing lands later and a tap can never
 * restyle the door. Cost: about 17 KB more gzipped HTML on / (110 to 127 KB) and
 * /solar-calculator.
 */

/** How many analysers are on screen right now (see the in-view effect below). */
let analysersInView = 0;

export default function BillAnalyser({ variant = 'section', door = 'analyser', intro }: { variant?: 'hero' | 'section'; door?: string; intro?: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('door');
  const [held, setHeld] = useState(false);
  const [sentEstimate, setSentEstimate] = useState(true);
  const [segment, setSegment] = useState<Segment>('domestic');
  const [config, setConfig] = useState<IntakeConfig | null>(null);
  const [photos, setPhotos] = useState<BillPhoto[]>([]);
  const [trayNote, setTrayNote] = useState<string | null>(null);
  const [stage, setStage] = useState<'sending' | 'reading' | 'still'>('sending');
  const [progress, setProgress] = useState(0);
  const [read, setRead] = useState<BillRead | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [perPick, setPerPick] = useState<'month' | 'two_months' | null>(null);
  const [kwhEdit, setKwhEdit] = useState<{ open: boolean; text: string; value: number | null; error: string | null }>({ open: false, text: '', value: null, error: null });
  const [amountEdit, setAmountEdit] = useState<{ open: boolean; text: string; value: number | null; error: string | null }>({ open: false, text: '', value: null, error: null });
  const [quote, setQuote] = useState<Quote | null>(null);
  const [quoteStatus, setQuoteStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [details, setDetails] = useState<CallDetails>(EMPTY_CALL);
  const [announce, setAnnounce] = useState('');
  const [online, setOnline] = useState(true);
  const [stickyOn, setStickyOn] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [fid, setFid] = useState('');

  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const askRef = useRef<HTMLDivElement>(null);
  const savingRef = useRef<HTMLDivElement>(null);
  const runRef = useRef(0);
  const lastFiles = useRef<File[]>([]);
  const photosRef = useRef<BillPhoto[]>([]);
  photosRef.current = photos;
  const viewed = useRef(false);


  useEffect(() => {
    setFid(flowId());
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    let alive = true;
    getConfig().then((c) => {
      if (alive && c) setConfig(c);
    });
    return () => {
      alive = false;
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  /* Seen: one event, the first time the analyser is on screen. */
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting) && !viewed.current) {
        viewed.current = true;
        track('analyser_view', { variant, door });
        funnel('analyser_viewed', { door, variant });
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [variant, door]);

  /* While the analyser is on screen, the chat bee and its toast step aside on a
     phone (intake.css): at the door they could sit over the road cards. A page can carry two analysers, so the flag counts them. */
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let counted = false;
    const set = (on: boolean) => {
      if (on === counted) return;
      counted = on;
      analysersInView += on ? 1 : -1;
      if (analysersInView > 0) document.body.dataset.analyserInView = '1';
      else delete document.body.dataset.analyserInView;
    };
    const io = new IntersectionObserver((es) => set(es.some((e) => e.isIntersecting)), { threshold: 0.1 });
    io.observe(el);
    return () => {
      io.disconnect();
      set(false);
    };
  }, []);

  /* While reading, revealing or asking on a phone, the chat bee and sticky bar step aside. */
  useEffect(() => {
    const active = phase !== 'door';
    if (active) document.body.dataset.analyserActive = '1';
    else delete document.body.dataset.analyserActive;
    return () => {
      delete document.body.dataset.analyserActive;
    };
  }, [phase]);

  /* Each new stage: focus its heading and bring it into view. */
  useEffect(() => {
    if (phase === 'door') return;
    const t = setTimeout(() => {
      const h = headRef.current;
      h?.focus({ preventScroll: true });
      // Bring the whole card into view under the site's fixed bar.
      const box = rootRef.current;
      if (!box) return;
      const top = box.getBoundingClientRect().top;
      if (top < 64 || top > window.innerHeight * 0.5) window.scrollTo({ top: window.scrollY + top - 84, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }, 40);
    return () => clearTimeout(t);
  }, [phase]);

  /* The reading stages are real: sending while the bytes go, reading after, "still" at 12 s. */
  useEffect(() => {
    if (phase !== 'reading' || stage !== 'reading') return;
    const t = setTimeout(() => setStage('still'), 12_000);
    return () => clearTimeout(t);
  }, [phase, stage]);

  /* ── The bill as the quote needs it ─────────────────────────── */

  const seg: Segment = read?.segment ?? segment;
  const isBiz = seg === 'commercial';
  const period = read?.period ?? perPick;
  const amount = amountEdit.value ?? read?.amountEur ?? null;
  const annualKwh = kwhEdit.value ?? read?.annualKwh ?? null;
  // Day, night and (on a smart bill) peak units, as printed. Peak units are
  // evening units on the day side of the meter, so the quote counts them as day.
  const split = useMemo(
    () => (read && read.dayKwh !== null && read.nightKwh !== null && read.dayKwh + read.nightKwh + (read.peakKwh ?? 0) > 0 ? { day: read.dayKwh, night: read.nightKwh, peak: read.peakKwh ?? 0 } : null),
    [read],
  );
  const splitTotal = split ? split.day + split.night + split.peak : 0;
  const dayPct = split ? Math.round((split.day / splitTotal) * 100) : null;
  const peakPct = split && split.peak > 0 ? Math.round((split.peak / splitTotal) * 100) : null;
  const nightPct = split && dayPct !== null ? 100 - dayPct - (peakPct ?? 0) : null;
  const knownSupplier = useMemo(() => {
    const s = read?.supplier;
    if (!s || !config) return null;
    const plain = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    return config.estimate.suppliers.find((x) => plain(s).includes(plain(x.name)) || plain(x.name).includes(plain(s)))?.name ?? null;
  }, [read?.supplier, config]);

  const qItem: QuoteRequestItem | null = useMemo(() => {
    if (!read) return null;
    const bill = amount !== null && period ? { amountEur: amount, period } : null;
    if (!bill && annualKwh === null) return null;
    // The split goes as yearly units, in the proportion the bill shows.
    let dayA: number | undefined;
    let nightA: number | undefined;
    if (split) {
      const base = annualKwh ?? (read.days ? (splitTotal * 365) / read.days : null);
      if (base) {
        dayA = Math.round((base * (split.day + split.peak)) / splitTotal);
        nightA = Math.round(base - dayA);
      }
    }
    return {
      segment: seg,
      bill,
      annualKwh,
      supplier: seg === 'domestic' ? knownSupplier : null,
      homeType: 'unknown',
      billRead: {
        unitRateEur: read.unitRateEur ?? undefined,
        standingChargeAnnualEur: read.standingChargeAnnualEur ?? undefined,
        dayKwh: dayA,
        nightKwh: nightA,
      },
    };
  }, [read, amount, period, annualKwh, split, splitTotal, seg, knownSupplier]);
  const qKey = qItem ? JSON.stringify(qItem) : null;

  useEffect(() => {
    if (!qItem) {
      setQuote(null);
      setQuoteStatus('idle');
      return;
    }
    let alive = true;
    setQuoteStatus('loading');
    getQuotes([qItem]).then((r) => {
      if (!alive) return;
      if (r && r[0]) {
        setQuote(r[0]);
        setQuoteStatus('ready');
        if (r[0].figures) setAnnounce(`What solar could save you: about ${eur(r[0].figures.annualSavingEur)} a year`);
        track('saving_view', { segment: seg, flow_id: fid });
      } else {
        setQuote(null);
        setQuoteStatus('error');
      }
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey]);

  /* Phones: the sticky "Send my savings" shows once the saving is seen and the ask is not. */
  useEffect(() => {
    if (phase !== 'reveal' || typeof IntersectionObserver === 'undefined') {
      setStickyOn(false);
      return;
    }
    let seen = false;
    let askIn = false;
    const update = () => setStickyOn(seen && !askIn && window.innerWidth < 1024);
    const io = new IntersectionObserver((es) => {
      for (const e of es) {
        if (e.target === savingRef.current && e.isIntersecting) seen = true;
        if (e.target === askRef.current) askIn = e.isIntersecting;
      }
      update();
    });
    if (savingRef.current) io.observe(savingRef.current);
    if (askRef.current) io.observe(askRef.current);
    return () => io.disconnect();
  }, [phase, quoteStatus]);

  /* ── Actions ───────────────────────────────────────────────── */

  const reset = useCallback(() => {
    runRef.current += 1;
    for (const p of photosRef.current) if (p.url) URL.revokeObjectURL(p.url);
    setPhotos([]);
    setTrayNote(null);
    setRead(null);
    setFailure(null);
    setPerPick(null);
    setKwhEdit({ open: false, text: '', value: null, error: null });
    setAmountEdit({ open: false, text: '', value: null, error: null });
    setQuote(null);
    setQuoteStatus('idle');
    setPhase('door');
  }, []);

  const fail = (reason: AnalyserFailure, partial: Partial<AnalyserRead> | null = null) => {
    setFailure({ reason, partial });
    setPhase('failed');
    setAnnounce(FAIL_COPY[reason].title);
    track('read_fail', { reason, flow_id: fid });
    funnel('read_fail', { door, reason, flow_id: fid });
  };

  /**
   * Photos in (1 Dec 2026, Cal: "more pictures"). The first lands on the
   * gather screen, which asks quietly for the back of the bill and another
   * bill; "Read my bill" sends whatever is there, so one photo still works.
   */
  const onFiles = async (list: FileList | File[] | null | undefined, method: 'camera' | 'file' | 'drop') => {
    const raw = Array.from(list ?? []);
    if (!raw.length) return;
    const first = photosRef.current.length === 0;
    const run = runRef.current;
    if (first) {
      track('upload_start', { method, segment, flow_id: fid });
      funnel('upload_started', { door, method, segment, flow_id: fid });
      // The exit quiz never interrupts someone who has started on their bill.
      try {
        sessionStorage.setItem('si_analyser_started', '1');
      } catch {
        /* private mode */
      }
    } else {
      track('upload_more', { method, count: photosRef.current.length + raw.length, flow_id: fid });
    }
    const room = MAX_BILL_PHOTOS - photosRef.current.length;
    const picked = raw.slice(0, Math.max(0, room));
    if (!picked.some(isBillFile)) {
      if (first) return fail('wrong_type');
      setTrayNote(FAIL_COPY.wrong_type.line);
      return;
    }
    const added: BillPhoto[] = [];
    let note: string | null = raw.length > room ? BILL_PHOTO_COPY.full : null;
    let total = totalBytes(photosRef.current);
    for (const f of picked.filter(isBillFile)) {
      const file = await shrinkBillPhoto(f);
      if (file.size > MAX_BYTES) {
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
    if (run !== runRef.current) {
      for (const p of added) if (p.url) URL.revokeObjectURL(p.url);
      return;
    }
    if (!added.length && first) return fail('too_big');
    setPhotos((p) => [...p, ...added]);
    setTrayNote(note);
    setPhase('gather');
    setAnnounce(added.length ? (photosRef.current.length + added.length === 1 ? 'Photo added' : `${photosRef.current.length + added.length} photos added`) : note ?? '');
  };

  const removePhoto = (id: string) => {
    const gone = photosRef.current.find((p) => p.id === id);
    if (gone?.url) URL.revokeObjectURL(gone.url);
    const left = photosRef.current.filter((p) => p.id !== id);
    setTrayNote(null);
    if (!left.length) return reset();
    setPhotos(left);
    setAnnounce(`Removed. ${left.length === 1 ? '1 photo' : `${left.length} photos`} left.`);
  };

  /** Every photo gathered, in one read. */
  const readAll = async (files: File[] = photosRef.current.map((p) => p.file)) => {
    if (!files.length) return;
    const run = (runRef.current += 1);
    lastFiles.current = files;
    setProgress(0);
    setStage('sending');
    setPhase('reading');
    setAnnounce('Reading your bill');
    track('read_start', { photos: files.length, flow_id: fid });
    const started = Date.now();
    const r = await upload(files, (p) => run === runRef.current && setProgress(p), () => run === runRef.current && setStage('reading'));
    if (run !== runRef.current) return;
    const d = r.data;
    // 413: the platform refused the size before our route ran (its body is not ours).
    if (r.status === 413) return fail('too_big');
    if (r.status === 0 || !d) return fail('offline');
    if (!d.ok) return fail(d.reason, d.partial ?? null);
    // The peak line rides beside the contract's fields; an older reader may not send it.
    const extra = d.read as Partial<BillRead>;
    const rd: BillRead = { ...d.read, peakRateEur: extra.peakRateEur ?? null, peakKwh: extra.peakKwh ?? null };
    setRead(rd);
    if (rd.segment) setSegment(rd.segment);
    if (rd.accountName && !details.name) setDetails((x) => ({ ...x, name: rd.accountName ?? '' }));
    setPhase('reveal');
    setAnnounce("Here's what your bill says");
    track('read_ok', {
      fields_read: Object.values(rd).filter((v) => v !== null).length,
      has_split: rd.dayKwh !== null && rd.nightKwh !== null,
      has_eircode: !!rd.eircode,
      ms: Date.now() - started,
      flow_id: fid,
    });
    track('reveal_view', { flow_id: fid });
    funnel('read_ok', { door, has_split: rd.dayKwh !== null && rd.nightKwh !== null, flow_id: fid });
  };

  const openCamera = () => {
    let seen = false;
    try {
      seen = localStorage.getItem(TIPS_KEY) === '1';
    } catch {
      seen = true;
    }
    if (!seen) {
      setPhase('tips');
      return;
    }
    cameraRef.current?.click();
  };

  const tipsGo = () => {
    try {
      localStorage.setItem(TIPS_KEY, '1');
    } catch {
      /* remembered for this visit only */
    }
    setPhase('door');
    cameraRef.current?.click();
  };

  /** To the manual side (Road 2), carrying everything read so far. Personal fields travel in this tab's storage, never the URL. */
  const toManual = (why: string) => {
    const p = (read ?? failure?.partial ?? null) as Partial<AnalyserRead> | null;
    const carry: AnalyserCarry = { v: 1, from: why, segment: p?.segment ?? segment, read: p, at: Date.now() };
    try {
      sessionStorage.setItem(CARRY_KEY, JSON.stringify(carry));
    } catch {
      /* the manual side still works, it just starts empty */
    }
    track('manual_fallback', { from_reason: why, carried: !!p, flow_id: fid });
    const per = p?.period === 'two_months' ? '2months' : 'month';
    const bill = p?.amountEur && p?.period ? p.amountEur : null;
    openIntake({ door: `analyser-${why}`, segment: (p?.segment ?? segment) === 'commercial' ? 'business' : 'home', step: bill ? 'time' : 'bill', bill, per });
  };

  const onSent = (res: SubmitResponse, d: CallDetails, sent: { estimate: boolean }) => {
    setDetails(d);
    setHeld(!!res.fallback);
    setSentEstimate(sent.estimate);
    setPhase('done');
    setAnnounce(callDoneCopy({ held: !!res.fallback, first: '', estimate: sent.estimate }).announce);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void onFiles(e.dataTransfer.files, 'drop');
  };

  /* ── Pieces ─────────────────────────────────────────────────── */

  const prov = (p: string) => ({ 'data-figure': '', 'data-prov': p });
  const tag = (t: 'bill' | 'worked' | 'none') => (
    <span className="si-tag" data-an-tag={t}>
      {t === 'bill' ? 'from your bill' : t === 'worked' ? 'worked out from this bill' : 'not on this bill'}
    </span>
  );

  const inputs = (
    <>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="si-sr"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const f = Array.from(e.target.files ?? []);
          e.target.value = '';
          void onFiles(f, 'camera');
        }}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/*,application/pdf"
        multiple
        className="si-sr"
        tabIndex={-1}
        aria-hidden="true"
        data-an-file=""
        onChange={(e) => {
          const f = Array.from(e.target.files ?? []);
          e.target.value = '';
          void onFiles(f, 'file');
        }}
      />
    </>
  );

  /* The full privacy words, folded behind one quiet line so nothing true is lost. */
  const privacy = (
    <details className="si-an-priv" data-an-privacy="">
      <summary className="si-an-priv__line">
        This site doesn&apos;t keep your bill. <span className="si-inline">How we handle your bill</span>
      </summary>
      <p className="si-an-privacy">
        This site doesn&apos;t store your bill. An AI reading service reads it and sends back the figures. We keep those figures with no name or address on them. Your name, Eircode and MPRN only reach us if you book the call.{' '}
        <a className="si-inline" href="/privacy#how-we-use">
          Our privacy notice
        </a>
      </p>
    </details>
  );

  // The grant the sub line promises: the home figure, or the doubled business one while it runs.
  const ndmgLive = ndmgDoubledLive();
  const grantWords = isBiz ? (ndmgLive ? `your grant (up to ${SOLAR_DATA.ndmgDoubled.maxLabel} under the doubled business grant)` : 'your grant') : `your grant (up to ${SOLAR_DATA.batteryGrant.withSolarMaxLabel})`;
  const segName = `si-an-seg-${door}`;
  const pickSegment = (next: Segment) => {
    if (next === segment) return;
    setSegment(next);
    track('segment_pick', { segment: next, flow_id: fid });
  };

  /* The first screen (11 Nov, Apple pass). Three zones: the message, the
     Home | Business control, then the two roads in the thumb zone. On a
     phone the zones spread down the whole visible screen; from 768 the
     message sits left and the control plus both roads sit right. */
  const doorCard = (
    <div className="si-an-card si-an-door" data-dragging={dragging ? 'true' : undefined} onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      <div className="si-an-door__pitch">
        <p className="si-an-kicker">Bill Analyser</p>
        <h2 className="si-an-door__title">See what solar saves you, from your bill.</h2>
        <p className="si-an-door__sub" data-an-sub="">
          Your yearly saving, the right system, {grantWords} and your payback, on screen in under a minute. We only ask for your details if you want the full estimate sent to you.
        </p>
      </div>
      <div className="si-an-door__mid">
        <div className="si-switch si-an-seg" role="radiogroup" aria-label="Whose bill is it?" data-an-segment="" data-at={isBiz ? '1' : '0'}>
          <span className="si-an-seg__thumb" aria-hidden="true" />
          <label>
            <input type="radio" name={segName} value="home" checked={!isBiz} onChange={() => pickSegment('domestic')} />
            Home
          </label>
          <label>
            <input type="radio" name={segName} value="business" checked={isBiz} onChange={() => pickSegment('commercial')} />
            Business
          </label>
        </div>
        {isBiz && ndmgLive ? (
          <p className="si-an-privacy si-an-ndmg" data-ndmg-short="">
            SEAI&apos;s {SOLAR_DATA.ndmgDoubled.name} is doubled until {SOLAR_DATA.ndmgDoubled.toLabel}, paid at the lower of the SEAI table or {SOLAR_DATA.ndmgDoubled.costShareLabel} of cost.{' '}
            <a className="si-inline" href="/commercial-solar-grant">
              The commercial solar grant
            </a>
          </p>
        ) : null}
      </div>
      <div className="si-an-door__act">
        <div className="si-an-roads" role="group" aria-label="Two ways to see your figures">
          <button type="button" className="si-photo si-an-road si-an-road--primary" onClick={() => fileRef.current?.click()} data-an-upload="" aria-describedby={`si-an-${door}-up-line`}>
            <span className="si-photo__icon si-an-road__icon" aria-hidden="true">
              <Upload size={20} />
            </span>
            <span className="si-photo__text">
              <span className="si-photo__title">Upload my bill</span>
              <span className="si-photo__line" aria-hidden="true">Photo or PDF. The PDF from your supplier&apos;s email works best.</span>
            </span>
            <ChevronRight className="si-photo__chev" size={16} aria-hidden="true" />
          </button>
          {/* Phones: the upload line sits under the button, so the button stays one clean line. */}
          <p className="si-an-road__note" id={`si-an-${door}-up-line`}>
            Photo or PDF. The PDF from your supplier&apos;s email works best.
          </p>
          <a
            className="si-photo si-an-road si-an-road--secondary"
            href={intakeHref({ door: `${door}-manual`, segment: isBiz ? 'business' : 'home', step: 'bill' })}
            data-an-manual-road=""
            onClick={(e) => {
              e.preventDefault();
              track('manual_fallback', { from_reason: 'no_bill', flow_id: fid });
              openIntake({ door: `${door}-manual`, segment: isBiz ? 'business' : 'home', step: 'bill' });
            }}
          >
            <span className="si-photo__icon si-an-road__icon" aria-hidden="true">
              <Keyboard size={20} />
            </span>
            <span className="si-photo__text">
              <span className="si-photo__title">Type my bill amount</span>
              <span className="si-photo__line">No bill to hand? Answer three questions instead.</span>
            </span>
            <ChevronRight className="si-photo__chev" size={16} aria-hidden="true" />
          </a>
        </div>
        <ul className="si-an-trust" aria-label="Why Solar Ireland">
          <li>SEAI Registered Installers</li>
          <li>5-year workmanship warranty</li>
          <li>We book your BER</li>
        </ul>
        {privacy}
      </div>
      {inputs}
    </div>
  );

  const tipsCard = (
    <div className="si-an-card si-an-tips">
      <h2 className="si-an-h" ref={headRef} tabIndex={-1}>
        Before you take the photo
      </h2>
      <ul className="si-an-tips__list">
        <li>Lay the bill flat.</li>
        <li>Fill the screen with the page that shows your units (kWh).</li>
        <li>Good light, no flash.</li>
      </ul>
      <div className="si-an-stack">
        <button type="button" className="si-btn si-btn--primary" onClick={tipsGo}>
          <Camera size={18} aria-hidden="true" /> Open camera
        </button>
        <button type="button" className="si-btn--quiet" onClick={() => setPhase('door')}>
          Not now
        </button>
      </div>
      {inputs}
    </div>
  );

  /* After the first photo: the quiet ask for more, and the read in one tap (1 Dec 2026). */
  const gatherCard = (
    <div className="si-an-card si-an-gather" data-an-gather="" onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      <div className="si-an-gather__pitch">
        <h2 className="si-an-h" ref={headRef} tabIndex={-1}>
          Want a more accurate read?
        </h2>
        <p className="si-an-line">One photo is enough. The back of the bill and other bills add more figures.</p>
      </div>
      <div className="si-an-gather__act">
        <BillPhotoTray
          photos={photos}
          note={trayNote}
          onRemove={removePhoto}
          onAdd={(why) => {
            track('upload_more_click', { why, count: photos.length, flow_id: fid });
            fileRef.current?.click();
          }}
        />
        <div className="si-an-stack">
          <button type="button" className="si-btn si-btn--primary" onClick={() => void readAll()} data-an-read="">
            {photos.length > 1 ? `Read all ${photos.length}` : 'Read my bill'}
          </button>
        </div>
      </div>
      {inputs}
    </div>
  );

  const readingCard = (
    <div className="si-an-card si-an-reading" role="status" aria-busy="true">
      <div className="si-an-thumb" aria-hidden="true">
        {photos[0]?.url ? <img src={photos[0].url} alt="" /> : <FileText size={40} />}
        <span className="si-an-scan" />
      </div>
      <div className="si-an-reading__text">
        <h2 className="si-an-h" ref={headRef} tabIndex={-1}>
          {stage === 'sending' ? 'Sending your bill' : stage === 'still' ? 'Still reading' : 'Reading your bill'} <Spinner />
        </h2>
        <p className="si-an-line">
          {stage === 'sending'
            ? `Sent ${Math.round(progress * 100)}%`
            : stage === 'still'
              ? 'Bills with a lot on them take a little longer.'
              : 'Our AI is reading your bill. This takes a few seconds.'}
        </p>
        {stage === 'sending' ? (
          <span className="si-an-progress" aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
          </span>
        ) : null}
        <button type="button" className="si-btn--quiet" onClick={reset}>
          {photos.length > 1 ? 'Wrong photos? Start again' : 'Wrong photo? Retake'}
        </button>
      </div>
    </div>
  );

  const failedCard = failure
    ? (() => {
        const c = FAIL_COPY[failure.reason];
        const carried = failure.partial && Object.keys(failure.partial).length ? failure.partial : null;
        const carriedWords = carried ? [carried.supplier ? 'your supplier' : null, carried.accountName ? 'your name' : null, carried.eircode ? 'your Eircode' : null].filter(Boolean) : [];
        const manualFirst = failure.reason === 'offline' || failure.reason === 'rate_limited';
        const answer = (
          <button type="button" className={`si-btn ${manualFirst ? 'si-btn--primary' : 'si-btn--secondary'}`} onClick={() => toManual(failure.reason)} data-an-manual="">
            Answer 3 questions
          </button>
        );
        const retry =
          failure.reason === 'rate_limited' ? null : failure.reason === 'unreadable' ? (
            <button type="button" className="si-btn si-btn--primary" onClick={() => { reset(); setTimeout(openCamera, 30); }} data-an-retry="">
              <RotateCcw size={18} aria-hidden="true" /> Retake the photo
            </button>
          ) : failure.reason === 'offline' ? (
            <button type="button" className="si-btn--quiet" onClick={() => { const f = lastFiles.current; if (f.length) void readAll(f); else reset(); }} data-an-retry="">
              Try your bill again
            </button>
          ) : (
            <button type="button" className="si-btn si-btn--primary" onClick={() => { reset(); setTimeout(() => fileRef.current?.click(), 30); }} data-an-retry="">
              {failure.reason === 'timeout' ? 'Try a photo' : failure.reason === 'not_bill' ? 'Try another' : 'Choose another'}
            </button>
          );
        return (
          <div className="si-an-card si-an-failed" data-reason={failure.reason}>
            <span className="si-an-failed__icon" aria-hidden="true">
              <Info size={22} />
            </span>
            <h2 className="si-an-h" ref={headRef} tabIndex={-1}>
              {c.title}
            </h2>
            <p className="si-an-line">{c.line}</p>
            {carriedWords.length ? <p className="si-an-line si-an-carried">We read {carriedWords.join(' and ')}, and we&apos;ll keep {carriedWords.length > 1 ? 'them' : 'it'} for you.</p> : null}
            <div className="si-an-stack">
              {manualFirst ? (
                <>
                  {answer}
                  {retry}
                </>
              ) : (
                <>
                  {retry}
                  {failure.reason === 'unreadable' ? (
                    <button type="button" className="si-btn si-btn--secondary" onClick={() => { reset(); setTimeout(() => fileRef.current?.click(), 30); }}>
                      Choose the PDF instead
                    </button>
                  ) : null}
                  {answer}
                </>
              )}
            </div>
            {inputs}
          </div>
        );
      })()
    : null;

  /* ── The reveal ───────────────────────────────────────────── */

  const figures = quote?.hasBasis ? quote.figures : null;

  const rows: { k: string; name: string; value: ReactNode; t: 'bill' | 'worked' | 'none'; extra?: ReactNode }[] = read
    ? [
        { k: 'supplier', name: 'Supplier', value: read.supplier ?? 'Not on this bill', t: read.supplier ? 'bill' : 'none' },
        {
          k: 'amount',
          name: 'This bill',
          value:
            amount !== null ? (
              <>
                <span {...prov(amountEdit.value !== null ? 'you_told_us' : 'from_your_bill')}>{eur(amount)}</span>
                {read.days ? ` for ${read.days} days` : period === 'month' ? ' for one month' : period === 'two_months' ? ' for two months' : ''}
              </>
            ) : (
              'Not on this bill'
            ),
          t: amountEdit.value !== null ? 'none' : amount !== null ? 'bill' : 'none',
        },
        {
          k: 'rate',
          name: 'Unit rate',
          value:
            read.unitRateEur !== null ? (
              read.nightRateEur !== null ? (
                <>
                  Day <span {...prov('from_your_bill')}>{cents(read.unitRateEur)}</span>, night <span {...prov('from_your_bill')}>{cents(read.nightRateEur)}</span>
                  {read.peakRateEur !== null ? (
                    <>
                      , peak <span {...prov('from_your_bill')}>{cents(read.peakRateEur)}</span>
                    </>
                  ) : null}
                </>
              ) : (
                <>
                  <span {...prov('from_your_bill')}>{cents(read.unitRateEur)}</span> a unit
                </>
              )
            ) : (
              'Not on this bill'
            ),
          t: read.unitRateEur !== null ? 'bill' : 'none',
        },
        {
          k: 'standing',
          name: 'Standing charge',
          value:
            read.standingChargeAnnualEur !== null ? (
              read.standingChargeUnit === 'per_day' && read.standingChargeEur !== null ? (
                <>
                  <span {...prov('from_your_bill')}>{cents(read.standingChargeEur)}</span> a day, about <span {...prov('from_your_bill')}>{eur(read.standingChargeAnnualEur)}</span> a year
                </>
              ) : (
                <>
                  About <span {...prov('from_your_bill')}>{eur(read.standingChargeAnnualEur)}</span> a year
                </>
              )
            ) : (
              'Not on this bill'
            ),
          t: read.standingChargeAnnualEur !== null ? 'bill' : 'none',
        },
        {
          k: 'units',
          name: 'Units on this bill',
          value:
            read.periodKwh !== null ? (
              <>
                <span {...prov('from_your_bill')}>{num(read.periodKwh)}</span> units{read.days ? ` over ${read.days} days` : ''}
              </>
            ) : (
              'Not on this bill'
            ),
          t: read.periodKwh !== null ? 'bill' : 'none',
        },
        {
          k: 'yearly',
          name: 'Yearly use',
          value:
            annualKwh !== null ? (
              <>
                About <span {...prov(kwhEdit.value !== null ? 'you_told_us' : read.annualKwhSource === 'bill' ? 'from_your_bill' : 'from_your_bill')}>{num(annualKwh)}</span> units a year
              </>
            ) : (
              'Not on this bill'
            ),
          t: kwhEdit.value !== null ? 'none' : read.annualKwhSource === 'bill' ? 'bill' : read.annualKwhSource === 'worked_out' ? 'worked' : 'none',
        },
      ]
    : [];

  const editTag = (label: string) => <span className="si-tag si-tag--fill">{label}</span>;

  const applyKwh = () => {
    const k = Number(kwhEdit.text.replace(/[,\s]/g, ''));
    if (!Number.isFinite(k) || k < 100 || k > 5_000_000) {
      setKwhEdit((x) => ({ ...x, error: 'Type the yearly units, for example 4,200.' }));
      return;
    }
    setKwhEdit({ open: false, text: '', value: Math.round(k), error: null });
    track('field_edited', { field: 'yearly', flow_id: fid });
  };
  const applyAmount = () => {
    const a = Number(amountEdit.text.replace(/[€,\s]/g, ''));
    if (!Number.isFinite(a) || a < 1 || a > 250_000) {
      setAmountEdit((x) => ({ ...x, error: 'Type the total on the bill, for example 190.40.' }));
      return;
    }
    setAmountEdit({ open: false, text: '', value: Math.round(a * 100) / 100, error: null });
    track('field_edited', { field: 'amount', flow_id: fid });
  };

  const editor = (k: 'amount' | 'yearly') => {
    const st = k === 'amount' ? amountEdit : kwhEdit;
    const set = k === 'amount' ? setAmountEdit : setKwhEdit;
    const apply = k === 'amount' ? applyAmount : applyKwh;
    if (!st.open) return null;
    return (
      <div className="si-an-edit">
        <label className="si-sr" htmlFor={`si-an-edit-${k}`}>
          {k === 'amount' ? 'The total on this bill, in euro' : 'Yearly use in units (kWh)'}
        </label>
        <div className="si-inline-field">
          <div className="si-input-wrap">
            <input
              id={`si-an-edit-${k}`}
              className="si-input"
              inputMode="decimal"
              enterKeyHint="done"
              value={st.text}
              aria-invalid={st.error ? 'true' : undefined}
              aria-describedby={st.error ? `si-an-edit-${k}-error` : `si-an-edit-${k}-hint`}
              onChange={(e) => set((x) => ({ ...x, text: e.target.value.replace(/[^\d.,€\s]/g, '').slice(0, 10), error: null }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  apply();
                }
              }}
            />
          </div>
          <button type="button" className="si-btn si-btn--secondary si-btn--sm" onClick={apply}>
            Use this
          </button>
        </div>
        {st.error ? (
          <p className="si-error" id={`si-an-edit-${k}-error`}>
            {st.error}
          </p>
        ) : (
          <p className="si-help" id={`si-an-edit-${k}-hint`}>
            {k === 'amount' ? "It's the total on the front of the bill." : "It's in the table headed \"Units\" or \"kWh\", or on your annual statement."}
          </p>
        )}
      </div>
    );
  };

  const revealCard = read ? (
    <div className="si-an-card si-an-reveal">
      <h2 className="si-an-h" ref={headRef} tabIndex={-1}>
        Here&apos;s what your bill says
      </h2>
      <p className="si-an-line">
        {[read.supplier, periodLabel(read.periodStart, read.periodEnd)].filter(Boolean).join(', ') || 'Your electricity bill'}
      </p>
      <dl className="si-an-rows">
        {rows.map((r, i) => (
          <div className="si-an-row" key={r.k} style={{ animationDelay: `${i * 70}ms` }} data-row={r.k}>
            <dt>{r.name}</dt>
            <dd>
              <span className="si-an-row__value">{r.value}</span>
              {r.k === 'amount' && amountEdit.value !== null ? editTag('you changed it') : r.k === 'yearly' && kwhEdit.value !== null ? editTag('you changed it') : tag(r.t)}
              {r.k === 'amount' || r.k === 'yearly' ? (
                <button
                  type="button"
                  className="si-btn--quiet si-an-row__edit"
                  aria-expanded={(r.k === 'amount' ? amountEdit : kwhEdit).open}
                  onClick={() => (r.k === 'amount' ? setAmountEdit : setKwhEdit)((x) => ({ ...x, open: !x.open, error: null }))}
                >
                  {(r.k === 'amount' ? amount : annualKwh) === null ? 'Add it' : 'Change'}
                  <span className="si-sr"> {r.name.toLowerCase()}</span>
                </button>
              ) : null}
            </dd>
            {r.k === 'amount' || r.k === 'yearly' ? editor(r.k) : null}
          </div>
        ))}
        {split && dayPct !== null && nightPct !== null ? (
          <div className="si-an-row si-an-row--split" style={{ animationDelay: `${rows.length * 70}ms` }} data-row="split">
            <dt>{peakPct !== null ? 'Day, peak and night' : 'Day and night'}</dt>
            <dd>
              <span className="si-an-row__value">
                <span {...prov('from_your_bill')}>{dayPct}%</span> day,{' '}
                {peakPct !== null ? (
                  <>
                    <span {...prov('from_your_bill')}>{peakPct}%</span> peak,{' '}
                  </>
                ) : null}
                <span {...prov('from_your_bill')}>{nightPct}%</span> night
              </span>
              {tag('bill')}
            </dd>
            <div className="si-an-split" aria-hidden="true">
              <span className="si-an-split__day" style={{ width: `${dayPct}%` }} />
              {peakPct !== null ? <span className="si-an-split__day" style={{ width: `${peakPct}%`, background: 'var(--si-fg)' }} /> : null}
              <span className="si-an-split__night" style={{ width: `${nightPct}%` }} />
            </div>
          </div>
        ) : read.unitRateEur !== null ? (
          <div className="si-an-row" data-row="split">
            <dt>Day and night</dt>
            <dd>
              <span className="si-an-row__value">Single-rate meter</span>
              {tag('bill')}
            </dd>
          </div>
        ) : null}
      </dl>
      {amount !== null && !period && annualKwh === null ? (
        <fieldset className="si-an-per">
          <legend className="si-label">Is that bill for one month or two?</legend>
          <p className="si-help si-an-per__help">We couldn&apos;t see the dates, and a two-month bill read as one would double your figures.</p>
          <div className="si-chips si-chips--best">
            <button type="button" className="si-chip si-chip--name" aria-pressed={perPick === 'month'} onClick={() => setPerPick('month')}>
              One month
            </button>
            <button type="button" className="si-chip si-chip--name" aria-pressed={perPick === 'two_months'} onClick={() => setPerPick('two_months')}>
              Two months
            </button>
          </div>
        </fieldset>
      ) : null}
      <p className="si-an-help si-mt-16">Does this look right? Tap Change on a figure to fix it.</p>
      <button type="button" className="si-btn--quiet" onClick={reset} data-an-different="">
        Use a different bill
      </button>
    </div>
  ) : null;

  /* The one insight, by rule (analyser-cro-spec 6). */
  const exportRate = figures?.exportRateEur ?? config?.estimate.exportRateEur ?? null;
  const insight: { variant: string; lead: ReactNode; support: ReactNode | null } | null = !read
    ? null
    : split && dayPct !== null && read.unitRateEur !== null
      ? {
          variant: 'split',
          lead: (
            <>
              <span {...prov('from_your_bill')}>{dayPct}%</span> of what you use is on your day rate, at <span {...prov('from_your_bill')}>{cents(read.unitRateEur)}</span> a unit. Solar panels work in daylight, so those are the units they replace.
            </>
          ),
          // The battery has its own case below; this line stays on the panels.
          support: <>We size panels to your day use, not your whole bill.</>,
        }
      : read.unitRateEur !== null && exportRate !== null
        ? {
            variant: 'single',
            lead: (
              <>
                Every unit you make and use yourself saves you <span {...prov('from_your_bill')}>{cents(read.unitRateEur)}</span>. Every unit you send back earns about <span {...prov('assumed')}>{cents(exportRate)}</span>.
              </>
            ),
            support: 'So the right size depends on what you use in daylight, not how big your roof is.',
          }
        : null;

  useEffect(() => {
    if (phase === 'reveal' && insight) track('insight_view', { variant: insight.variant, flow_id: fid });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, insight?.variant]);

  const standingLine =
    read && read.standingChargeAnnualEur !== null ? (
      <p className="si-an-standing">
        About <span {...prov('from_your_bill')}>{eur(read.standingChargeAnnualEur)}</span> a year of your bill is standing charge. That stays whatever you do. Solar works on the rest.
      </p>
    ) : null;

  /*
   * The battery case, built only from this bill (Cal, 8 Nov 2026: "a good
   * reason for a battery on peak hours and night rate which you need a
   * consultant to further review"). Rates and units as printed, the SEAI
   * battery grant as the one assumed figure, and no battery saving or price:
   * the site's estimate is panels only, the battery is the consultant's to
   * size. It is also the honest reason for the call, because whether a
   * battery pays turns on when the home uses power, which no bill shows.
   */
  const battery: { variant: 'peak' | 'night' | 'single'; body: ReactNode } | null = (() => {
    if (!read || read.unitRateEur === null) return null;
    const day = read.unitRateEur;
    const grant = !isBiz ? (
      <p className="si-an-line">
        SEAI pays a <span {...prov('assumed')}>{SOLAR_DATA.batteryGrant.label}</span> grant on a battery of {SOLAR_DATA.batteryGrant.minLabel.replace(' kWh', '\u00a0kWh')}.
      </p>
    ) : null;
    if (read.peakRateEur !== null || read.nightRateEur !== null) {
      const hasPeak = read.peakRateEur !== null;
      const lead = hasPeak ? (
        <p className="si-an-insight__lead">
          Your peak rate is <span {...prov('from_your_bill')}>{cents(read.peakRateEur as number)}</span> a unit. Those are your dearest units, the ones a battery covers.
        </p>
      ) : (
        <p className="si-an-insight__lead">
          Your night rate is <span {...prov('from_your_bill')}>{cents(read.nightRateEur as number)}</span> a unit, against <span {...prov('from_your_bill')}>{cents(day)}</span> by day.
        </p>
      );
      const peakLine = hasPeak ? (
        <p className="si-an-line">
          Peak is usually 5pm to 7pm on a smart tariff.
          {read.peakKwh !== null && read.peakKwh > 0 ? (
            <>
              {' '}
              <span {...prov('from_your_bill')}>{num(read.peakKwh)}</span> units on this bill were at that rate.
            </>
          ) : null}
        </p>
      ) : null;
      const nightLine =
        read.nightRateEur !== null ? (
          <p className="si-an-line">
            {hasPeak ? (
              <>
                Your night rate is <span {...prov('from_your_bill')}>{cents(read.nightRateEur)}</span>, against <span {...prov('from_your_bill')}>{cents(day)}</span> by day.{' '}
              </>
            ) : null}
            {nightPct !== null ? (
              <>
                <span {...prov('from_your_bill')}>{nightPct}%</span> of your units are already at night.{' '}
              </>
            ) : null}
            A battery can store cheap night units, or daytime solar, and use them in the evening instead of buying at the {hasPeak ? 'peak or day' : 'day'} rate.
          </p>
        ) : (
          <p className="si-an-line">A battery can keep daytime solar for the evening instead of buying at the peak rate.</p>
        );
      return {
        variant: hasPeak ? 'peak' : 'night',
        body: (
          <>
            {lead}
            {peakLine}
            {nightLine}
            {grant}
            <p className="si-an-line">
              Whether a battery pays for your home depends on when you use power: evenings, an EV, a heat pump, the immersion. A bill can&apos;t show that, so the saving below is for panels only. A consultant reviews your home&apos;s energy use with you on the free 15-minute call.
            </p>
          </>
        ),
      };
    }
    return {
      variant: 'single',
      body: (
        <>
          <p className="si-an-line">
            Your bill is on one 24-hour rate of <span {...prov('from_your_bill')}>{cents(day)}</span> a unit, so there is no cheaper night rate to store. A battery here would keep daytime solar for the evening.{' '}
            {!isBiz ? (
              <>
                SEAI pays a <span {...prov('assumed')}>{SOLAR_DATA.batteryGrant.label}</span> grant on a battery of {SOLAR_DATA.batteryGrant.minLabel.replace(' kWh', '\u00a0kWh')}.{' '}
              </>
            ) : null}
            Whether it pays depends on when you use power, which a bill can&apos;t show. A consultant goes through that with you on the call.
          </p>
        </>
      ),
    };
  })();

  useEffect(() => {
    if (phase === 'reveal' && battery) track('battery_view', { variant: battery.variant, flow_id: fid });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, battery?.variant]);

  const batteryBlock = battery ? (
    <div className="si-an-saving si-an-battery" data-battery={battery.variant}>
      <p className="si-an-kicker">A battery, from your bill</p>
      {battery.body}
    </div>
  ) : null;

  const savingBlock = (
    <div className="si-an-saving" ref={savingRef}>
      <p className="si-an-kicker">What solar could save you</p>
      {quoteStatus === 'ready' && figures ? (
        <>
          <p className="si-an-saving__fig">
            About <b {...prov('estimate')}>{eur(figures.annualSavingEur)}</b> a year
          </p>
          {isBiz ? (
            <p className="si-an-line">
              With about <span {...prov('estimate')}>{kwp(figures.kwp)}</span> of panels and the NDMG grant of up to <span {...prov('estimate')}>{eur(figures.grantEur)}</span>. Indicative, not a quote. We work out the price with you after the call.
            </p>
          ) : (
            <p className="si-an-line">
              With <span {...prov('estimate')}>{kwp(figures.kwp)}</span> of panels sized to your use
              {figures.sizedAtMinimum ? ', our smallest system' : ''}.
              {figures.netCostEur != null ? (
                <>
                  {' '}
                  About <span {...prov('estimate')}>{eur(figures.netCostEur)}</span> after the <span {...prov('estimate')}>{eur(figures.grantEur)}</span> SEAI panels grant
                  {figures.paybackYears != null ? (
                    <>
                      , paying for itself in about <span {...prov('estimate')}>{years(figures.paybackYears)}</span>
                    </>
                  ) : null}
                  .
                </>
              ) : null}{' '}
              A close estimate, not a quote.
            </p>
          )}
          {/* Stage 1, the 20-year thread: the quote's own horizon figure. */}
          {!isBiz && figures.annualSavingEur > 0 ? (
            <p className="si-an-line" data-horizon="">
              Over <span {...prov('settings')}>{figures.horizonYears} years</span>, about <b {...prov('estimate')}>{eur(lifetimeSavingsAtTodaysPricesEur(figures.annualSavingEur, figures.horizonYears))}</b> at today&apos;s electricity prices. The panels carry a {SOLAR_DATA.system.panelWarranty}-year warranty, and we stay with your home through those years.
            </p>
          ) : null}
        </>
      ) : quoteStatus === 'error' ? (
        <p className="si-an-line si-an-saving__down">We can&apos;t work out your saving this second. We can go through it with you on the call.</p>
      ) : quoteStatus === 'loading' ? (
        <div aria-busy="true">
          <span className="si-skel si-skel--hero" />
          <span className="si-skel" style={{ height: 18, width: '70%', marginTop: 12, display: 'block' }} />
        </div>
      ) : (
        <p className="si-an-line">Tell us whether the bill is for one month or two and your saving appears here.</p>
      )}
    </div>
  );

  const carry = read ? { eircode: read.eircode, mprn: read.mprn, address: read.address } : null;
  const billRead: CallBillRead | null = read
    ? {
        supplier: read.supplier,
        periodStart: read.periodStart,
        periodEnd: read.periodEnd,
        amountEur: amount,
        period,
        unitRateEur: read.unitRateEur,
        nightRateEur: read.nightRateEur,
        standingChargeAnnualEur: read.standingChargeAnnualEur,
        periodKwh: read.periodKwh,
        dayKwh: read.dayKwh,
        nightKwh: read.nightKwh,
        annualKwh,
      }
    : null;

  const ask = (
    <div className="si-an-ask" ref={askRef} id={`${door}-ask`}>
      <CallAsk
        idPrefix={`si-an-${door}`}
        details={details}
        onDetails={(p) => setDetails((d) => ({ ...d, ...p }))}
        online={online}
        heading={askHeadline({ estimate: !!quote?.quoteToken, battery: !!battery, business: isBiz }).heading}
        headingLevel="h3"
        sub={askHeadline({ estimate: !!quote?.quoteToken, battery: !!battery, business: isBiz }).sub}
        ctx={{
          segment: seg,
          door,
          road: 'analyser',
          src: null,
          pkg: null,
          countyContext: null,
          flowId: fid,
          monthlyBill: amount !== null && period ? (period === 'two_months' ? amount / 2 : amount) : null,
          annualKwh,
          billPeriod: period,
          supplier: knownSupplier ?? read?.supplier ?? null,
          quoteToken: quote?.quoteToken ?? null,
          billRead,
          carry,
        }}
        onSent={onSent}
      />
    </div>
  );

  const doneCard = (
    <div className="si-an-card si-an-done">
      <CallDone details={details} headingRef={headRef} headingLevel="h2" held={held} estimate={sentEstimate} />
    </div>
  );

  let body: ReactNode;
  if (phase === 'door') body = doorCard;
  else if (phase === 'tips') body = tipsCard;
  else if (phase === 'gather') body = gatherCard;
  else if (phase === 'reading') body = readingCard;
  else if (phase === 'failed') body = failedCard;
  else if (phase === 'done') body = doneCard;
  else
    body = (
      <div className="si-an-lanes">
        <div className="si-an-lane">{revealCard}</div>
        <div className="si-an-lane si-an-lane--right si-an-card">
          {insight ? (
            <div className="si-an-insight">
              <p className="si-an-insight__lead">{insight.lead}</p>
              {insight.support ? <p className="si-an-line">{insight.support}</p> : null}
              {standingLine}
            </div>
          ) : standingLine ? (
            <div className="si-an-insight">{standingLine}</div>
          ) : null}
          {batteryBlock}
          {savingBlock}
          {ask}
        </div>
      </div>
    );

  const wide = phase !== 'door';

  return (
    <div
      ref={rootRef}
      // Every "Analyse my bill" door on the site links to #calculator (nav,
      // hero, sticky bar, footer). One analyser per page, so the id is safe.
      id="calculator"
      className={`si-analyser si-an--${variant}`}
      data-phase={phase}
      data-segment={seg}
      data-reason={phase === 'failed' ? failure?.reason : undefined}
      data-wide={wide ? 'true' : 'false'}
    >
      {/* Equal gutters at every width: the site's own section container
          (WhySolar), so neither lane sits flush to a screen edge. */}
      <div className="px-4 sm:px-6 lg:px-8">
        <div className="max-w-6xl xl:max-w-[74rem] 2xl:max-w-[78rem] mx-auto">
          {variant === 'hero' && !wide ? (
            <div className="si-an-hero">
              <div className="si-an-hero__intro">{intro}</div>
              <div className="si-an-hero__door">{body}</div>
            </div>
          ) : (
            <div className="si-an-body">{body}</div>
          )}
        </div>
      </div>
      {stickyOn ? (
        <div className="si-an-sticky">
          <button
            type="button"
            className="si-btn si-btn--primary"
            onClick={() => {
              const el = document.getElementById(`si-an-${door}-name`);
              askRef.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
              setTimeout(() => el?.focus({ preventScroll: true }), 350);
            }}
          >
            Send my estimate
          </button>
        </div>
      ) : null}
      <div className="si-sr" aria-live="polite" role="status">
        {announce}
      </div>
    </div>
  );
}
