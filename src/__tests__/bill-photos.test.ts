// @vitest-environment node
/**
 * More bill photos in one read (Cal, 1 Dec 2026). Both bill routes take up to
 * four "bill" parts, still take one, refuse too many or too big, and send
 * every part to the reader in ONE call. fetch is mocked: nothing real is sent.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const PDF = new TextEncoder().encode('%PDF-1.7\n');

const jpg = (name = 'bill.jpg') => new File([JPG], name, { type: 'image/jpeg' });
const png = (name = 'back.png') => new File([PNG], name, { type: 'image/png' });
const pdf = (name = 'bill.pdf') => new File([PDF], name, { type: 'application/pdf' });

let ip = 0;
const request = (url: string, files: File[]) => {
  const form = new FormData();
  for (const f of files) form.append('bill', f);
  ip += 1;
  return new Request(url, { method: 'POST', body: form, headers: { 'x-forwarded-for': `198.51.100.${ip % 250}` } });
};

const READ = {
  isElectricityBill: true,
  supplier: 'Electric Ireland',
  periodStart: '2026-08-01',
  periodEnd: '2026-09-30',
  amountDueEur: 284,
  unitRateEur: 0.38,
  standingChargeEur: 0.69,
  standingChargeUnit: 'per_day',
  dayKwh: 400,
  nightKwh: 300,
  totalKwh: 700,
  annualKwh: null,
};

type Sent = { content: { type: string; text?: string; image_url?: { url: string }; file?: { filename: string; file_data: string } }[] }[];

function mockReader(reply: unknown = READ) {
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    void url;
    void init;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}
const sentMessages = (fn: ReturnType<typeof mockReader>, call = 0) => JSON.parse(String(fn.mock.calls[call][1]?.body)).messages as Sent;

beforeEach(() => {
  delete process.env.AISOLAR_INGEST_URL;
  delete process.env.AISOLAR_SOURCE_KEY;
  process.env.OPENROUTER_API_KEY = 'test-key-not-real';
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.INTAKE_CONTRACT_MODE;
  delete process.env.OPENROUTER_API_KEY;
});

/* ------------------------------------------------------------------ */

describe('readBillFiles: every part checked, the whole capped', () => {
  const TYPES = new Set(['image/jpeg', 'image/png', 'application/pdf']);
  const form = (files: File[]) => {
    const f = new FormData();
    for (const x of files) f.append('bill', x);
    return f;
  };

  it('takes one part, and several in order', async () => {
    const { readBillFiles } = await import('@/lib/intake/billFiles');
    const one = await readBillFiles(form([jpg()]), TYPES);
    expect(one).toMatchObject({ ok: true });
    if (one.ok) expect(one.files.map((f) => f.mime)).toEqual(['image/jpeg']);
    const three = await readBillFiles(form([jpg(), png(), pdf()]), TYPES);
    expect(three.ok).toBe(true);
    if (three.ok) expect(three.files.map((f) => f.mime)).toEqual(['image/jpeg', 'image/png', 'application/pdf']);
  });

  it('refuses none, more than four, a bad type, and too big alone or together', async () => {
    const { readBillFiles, MAX_TOTAL_BYTES } = await import('@/lib/intake/billFiles');
    expect(await readBillFiles(form([]), TYPES)).toEqual({ ok: false, reason: 'none' });
    expect(await readBillFiles(null, TYPES)).toEqual({ ok: false, reason: 'none' });
    expect(await readBillFiles(form([jpg(), jpg(), jpg(), jpg(), jpg()]), TYPES)).toEqual({ ok: false, reason: 'too_many' });
    expect(await readBillFiles(form([jpg(), new File([new TextEncoder().encode('<html>')], 'x', { type: '' })]), TYPES)).toEqual({ ok: false, reason: 'wrong_type' });
    const big = new Uint8Array(MAX_TOTAL_BYTES + 1);
    big.set(JPG);
    expect(await readBillFiles(form([new File([big], 'a.jpg', { type: 'image/jpeg' })]), TYPES)).toEqual({ ok: false, reason: 'too_big' });
    const half = new Uint8Array(Math.ceil(MAX_TOTAL_BYTES / 2) + 10);
    half.set(JPG);
    expect(await readBillFiles(form([new File([half], 'a.jpg', { type: 'image/jpeg' }), new File([half], 'b.jpg', { type: 'image/jpeg' })]), TYPES)).toEqual({ ok: false, reason: 'too_big' });
  });

  it('one photo keeps the prompt exactly as it was; several add the combine note', async () => {
    const { combineNote } = await import('@/lib/intake/billFiles');
    expect(combineNote(1)).toBe('');
    const note = combineNote(3);
    expect(note).toMatch(/front and back of one bill/);
    expect(note).toMatch(/most recent bill/);
    expect(note).toMatch(/Never invent/);
    expect(note).not.toMatch(/—/);
  });

  it('works the year out from back-to-back bills, never from one bill', async () => {
    const { combinedAnnual } = await import('@/lib/intake/billFiles');
    // Six two-month bills, a year end to end.
    expect(combinedAnnual({ combinedStart: '2025-10-01', combinedEnd: '2026-09-30', combinedKwh: 4200 }, 61)).toBe(4200);
    // Two bills, 122 days: scaled to a year.
    expect(combinedAnnual({ combinedStart: '2026-06-01', combinedEnd: '2026-09-30', combinedKwh: 1220 }, 61)).toBe(3650);
    // No more days than the one bill: nothing to add.
    expect(combinedAnnual({ combinedStart: '2026-08-01', combinedEnd: '2026-09-30', combinedKwh: 700 }, 61)).toBeNull();
    expect(combinedAnnual({ combinedStart: null, combinedEnd: null, combinedKwh: null }, 61)).toBeNull();
    expect(combinedAnnual({ combinedStart: '2026-09-30', combinedEnd: '2026-06-01', combinedKwh: 900 }, 61)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */

describe('/api/analyse-bill with several photos', () => {
  const post = async (files: File[]) => {
    const { POST } = await import('@/app/api/analyse-bill/route');
    return POST(request('http://localhost/api/analyse-bill', files));
  };

  it('one photo still works, with the prompt unchanged and one image part', async () => {
    const fn = mockReader();
    const res = await post([jpg()]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.read.supplier).toBe('Electric Ireland');
    expect(fn).toHaveBeenCalledTimes(1);
    const { ANALYSER_PROMPT } = await import('@/lib/analyser/read');
    const content = sentMessages(fn)[0].content;
    expect(content).toHaveLength(2);
    expect(content[0].text).toBe(ANALYSER_PROMPT);
    expect(content[1].type).toBe('image_url');
  });

  it('three parts go in ONE call: the prompt says to combine them, a PDF as a file part', async () => {
    const fn = mockReader();
    const res = await post([jpg(), png(), pdf()]);
    expect(res.status).toBe(200);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(String(fn.mock.calls[0][0])).toContain('openrouter.ai');
    const content = sentMessages(fn)[0].content;
    expect(content.map((c) => c.type)).toEqual(['text', 'image_url', 'image_url', 'file']);
    expect(content[0].text).toMatch(/You have 3 images or files/);
    expect(content[1].image_url?.url.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(content[2].image_url?.url.startsWith('data:image/png;base64,')).toBe(true);
    expect(content[3].file?.file_data.startsWith('data:application/pdf;base64,')).toBe(true);
  });

  it('the yearly figure from several bills is worked out on the server, never shown as printed', async () => {
    mockReader({ ...READ, combinedStart: '2025-10-01', combinedEnd: '2026-09-30', combinedKwh: 4200 });
    const body = await (await post([jpg(), jpg('older.jpg')])).json();
    expect(body.ok).toBe(true);
    expect(body.read.annualKwh).toBe(4200);
    expect(body.read.annualKwhSource).toBe('worked_out');
  });

  it('a printed yearly figure still wins over the combined one', async () => {
    mockReader({ ...READ, annualKwh: 5000, combinedStart: '2025-10-01', combinedEnd: '2026-09-30', combinedKwh: 4200 });
    const body = await (await post([jpg(), jpg('older.jpg')])).json();
    expect(body.read.annualKwh).toBe(5000);
    expect(body.read.annualKwhSource).toBe('bill');
  });

  it('more than four is refused as too big, before any read', async () => {
    const fn = mockReader();
    const res = await post([jpg(), jpg(), jpg(), jpg(), jpg()]);
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ ok: false, reason: 'too_big' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('too big together is refused, and a bad part refuses the lot', async () => {
    const fn = mockReader();
    const { MAX_TOTAL_BYTES } = await import('@/lib/intake/billFiles');
    const half = new Uint8Array(Math.ceil(MAX_TOTAL_BYTES / 2) + 10);
    half.set(JPG);
    const big = await post([new File([half], 'a.jpg', { type: 'image/jpeg' }), new File([half], 'b.jpg', { type: 'image/jpeg' })]);
    expect(big.status).toBe(413);
    const bad = await post([jpg(), new File([new TextEncoder().encode('<html>')], 'x.html', { type: 'text/html' })]);
    expect(bad.status).toBe(415);
    expect(await bad.json()).toMatchObject({ reason: 'wrong_type' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('stub mode reads nothing and sends nothing, for several parts too', async () => {
    process.env.INTAKE_CONTRACT_MODE = 'stub';
    const fn = mockReader();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = post([jpg(), png()]);
    await vi.advanceTimersByTimeAsync(5000);
    const res = await p;
    vi.useRealTimers();
    expect(res.status).toBe(200);
    expect(fn).not.toHaveBeenCalled();
  });
});

/* ------------------------------------------------------------------ */

describe('/api/intake/bill with several photos', () => {
  const post = async (files: File[]) => {
    const { POST } = await import('@/app/api/intake/bill/route');
    return POST(request('http://localhost/api/intake/bill', files));
  };

  it('stub: one or several parts are taken, too many and too big refused', async () => {
    process.env.INTAKE_CONTRACT_MODE = 'stub';
    const fn = mockReader();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const run = async (files: File[]) => {
      const p = post(files);
      await vi.advanceTimersByTimeAsync(3000);
      return p;
    };
    expect((await run([jpg()])).status).toBe(200);
    expect((await run([jpg(), png(), pdf()])).status).toBe(200);
    const many = await run([jpg(), jpg(), jpg(), jpg(), jpg()]);
    expect(many.status).toBe(413);
    expect(await many.json()).toMatchObject({ ok: false, reason: 'too_large' });
    const { MAX_TOTAL_BYTES } = await import('@/lib/intake/billFiles');
    const half = new Uint8Array(Math.ceil(MAX_TOTAL_BYTES / 2) + 10);
    half.set(JPG);
    const big = await run([new File([half], 'a.jpg', { type: 'image/jpeg' }), new File([half], 'b.jpg', { type: 'image/jpeg' })]);
    expect(big.status).toBe(413);
    vi.useRealTimers();
    expect(fn).not.toHaveBeenCalled();
  });

  it('the live reader sends every part in one call, a PDF as a file part', async () => {
    const { readBillWithVision, PROMPT } = await import('@/lib/intake/live/billRead');
    const fn = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(READ) } }] }), { status: 200 }));
    const files = [
      { mime: 'image/jpeg', bytes: Buffer.from(JPG) },
      { mime: 'image/png', bytes: Buffer.from(PNG) },
      { mime: 'application/pdf', bytes: Buffer.from(PDF) },
    ];
    const v = await readBillWithVision(files, fn as unknown as typeof fetch);
    expect(v.ok).toBe(true);
    expect(fn).toHaveBeenCalledTimes(1);
    const content = (JSON.parse(String((fn.mock.calls[0] as unknown as [string, RequestInit])[1].body)).messages as Sent)[0].content;
    expect(content.map((c) => c.type)).toEqual(['text', 'image_url', 'image_url', 'file']);
    expect(content[0].text?.startsWith(PROMPT)).toBe(true);
    expect(content[0].text).toMatch(/You have 3 images or files/);
  });

  it('the live reader with one photo (or a bare File) sends the prompt unchanged', async () => {
    const { readBillWithVision, PROMPT } = await import('@/lib/intake/live/billRead');
    const fn = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(READ) } }] }), { status: 200 }));
    expect((await readBillWithVision(jpg(), fn as unknown as typeof fetch)).ok).toBe(true);
    const content = (JSON.parse(String((fn.mock.calls[0] as unknown as [string, RequestInit])[1].body)).messages as Sent)[0].content;
    expect(content).toHaveLength(2);
    expect(content[0].text).toBe(PROMPT);
  });

  it('toBillRead takes a year from bills covering about a year, never from a short run', async () => {
    const { toBillRead } = await import('@/lib/intake/live/billRead');
    expect(toBillRead({ ...READ, combinedStart: '2025-10-01', combinedEnd: '2026-09-30', combinedKwh: 4200 }, []).annualKwh).toBe(4200);
    expect(toBillRead({ ...READ, combinedStart: '2026-06-01', combinedEnd: '2026-09-30', combinedKwh: 1220 }, []).annualKwh).toBeNull();
    expect(toBillRead({ ...READ, annualKwh: 5000, combinedStart: '2025-10-01', combinedEnd: '2026-09-30', combinedKwh: 4200 }, []).annualKwh).toBe(5000);
  });
});

/* ------------------------------------------------------------------ */

describe('shrinkBillPhoto: photos shrink before they leave the phone', () => {
  const big = (w: number, h: number) => ({
    decode: vi.fn(async () => ({ width: w, height: h, close: vi.fn() })),
    encode: vi.fn(async (_b: unknown, _width: number, _height: number) => new Blob([new Uint8Array(200_000)], { type: 'image/jpeg' })),
  });

  it('a large photo comes back as a JPEG with a long edge of 1600 px', async () => {
    const { shrinkBillPhoto, BILL_LONG_EDGE } = await import('@/lib/intake/billPhotos');
    const env = big(4032, 3024);
    const out = await shrinkBillPhoto(new File([new Uint8Array(3_000_000)], 'IMG_1.jpeg', { type: 'image/jpeg' }), env);
    expect(env.encode).toHaveBeenCalledTimes(1);
    const [, w, h, q] = env.encode.mock.calls[0];
    expect(Math.max(w, h)).toBe(BILL_LONG_EDGE);
    expect(w).toBe(1600);
    expect(h).toBe(1200);
    expect(q).toBeGreaterThan(0.7);
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('IMG_1.jpg');
    expect(out.size).toBe(200_000);
  });

  it('four shrunk photos stay well under the request cap', async () => {
    const { shrinkBillPhoto, MAX_BILL_TOTAL, MAX_BILL_PHOTOS } = await import('@/lib/intake/billPhotos');
    let total = 0;
    for (let i = 0; i < MAX_BILL_PHOTOS; i++) total += (await shrinkBillPhoto(new File([new Uint8Array(3_000_000)], `p${i}.jpg`, { type: 'image/jpeg' }), big(4000, 3000))).size;
    expect(total).toBeLessThan(MAX_BILL_TOTAL / 2);
    expect(MAX_BILL_TOTAL).toBeLessThan(4.5 * 1024 * 1024);
  });

  it('a PDF, a small photo and an undecodable photo come back as they were', async () => {
    const { shrinkBillPhoto } = await import('@/lib/intake/billPhotos');
    const env = big(1000, 800);
    const p = pdf();
    expect(await shrinkBillPhoto(p, env)).toBe(p);
    const small = new File([new Uint8Array(300_000)], 's.jpg', { type: 'image/jpeg' });
    expect(await shrinkBillPhoto(small, env)).toBe(small);
    expect(env.encode).not.toHaveBeenCalled();
    const heic = new File([new Uint8Array(2_000_000)], 'h.heic', { type: 'image/heic' });
    const broken = { decode: vi.fn(async () => { throw new Error('no decoder'); }), encode: vi.fn() };
    expect(await shrinkBillPhoto(heic, broken)).toBe(heic);
    expect(await shrinkBillPhoto(heic, null)).toBe(heic);
  });

  it('a HEIC the browser can decode is always turned into a JPEG', async () => {
    const { shrinkBillPhoto } = await import('@/lib/intake/billPhotos');
    const out = await shrinkBillPhoto(new File([new Uint8Array(100_000)], 'h.heic', { type: 'image/heic' }), big(1200, 900));
    expect(out.type).toBe('image/jpeg');
  });

  it('the asks: the back after one photo (not after a PDF), another bill until four', async () => {
    const { billPhotoHints } = await import('@/lib/intake/billPhotos');
    expect(billPhotoHints([{ pdf: false }])).toEqual({ back: true, another: true, full: false });
    expect(billPhotoHints([{ pdf: true }])).toEqual({ back: false, another: true, full: false });
    expect(billPhotoHints([{ pdf: false }, { pdf: false }, { pdf: false }])).toEqual({ back: false, another: true, full: false });
    expect(billPhotoHints([{ pdf: false }, { pdf: false }, { pdf: false }, { pdf: false }])).toEqual({ back: false, another: false, full: true });
  });

  it('the copy has no em dashes', async () => {
    const { BILL_PHOTO_COPY } = await import('@/lib/intake/billPhotos');
    for (const line of Object.values(BILL_PHOTO_COPY)) expect(line).not.toMatch(/—/);
  });
});
