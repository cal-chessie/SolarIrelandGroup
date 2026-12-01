import { NextResponse } from 'next/server';
import type { AnalyserFailure, AnalyserRead, AnalyserResponse } from '@/lib/intake/contract';
import { billParts, combinedAnnual, combineNote, readBillFiles } from '@/lib/intake/billFiles';
import { intakeMode } from '@/lib/intake/mode';
import { scenarioOf, sleep } from '@/lib/intake/stub/state';
import { ANALYSER_PROMPT, anonymousOf, canPrice, isNotABill, toAnalyserRead } from '@/lib/analyser/read';
import { STUB_FAILURES, STUB_READS } from '@/lib/analyser/stub';
import { modelFields } from '@/lib/aiModels';

/**
 * POST /api/analyse-bill  (multipart, field "bill": a photo, screenshot or PDF,
 * repeated up to four times since 1 Dec 2026: the front and back of a bill
 * and/or more bills. All parts go to the reader in one call; see
 * src/lib/intake/billFiles.ts. One part reads exactly as before.)
 *
 * Cal's Bill Analyser, rebuilt for the call funnel (4 Nov 2026). It READS the
 * bill and nothing else: every field comes back as printed or null, and the
 * saving is priced by /api/intake/quote, the same AISolar quote the manual
 * side shows, so one bill has one number (CALL-FUNNEL-PLAN ruling 1). The old
 * route's own maths, its supplier-table rates shown as the customer's, and
 * its "160" and "4800" stand-ins are gone (ruling 2).
 *
 * What happens to the file, exactly (the privacy line on the page says this
 * and no more):
 *   1. It is held in this server's memory for this one request. It is never
 *      written to disk, logged, or kept after the answer goes back.
 *   2. It is sent to OpenRouter (the AI reading service, model
 *      BILL_VISION_MODEL, else the list in src/lib/aiModels.ts) to pick out the
 *      figures. What OpenRouter and the model provider retain is governed by
 *      that account's settings, which no code here can see, so the page makes
 *      no promise about them.
 *   3. The figures come back to the visitor's browser, including the name,
 *      Eircode, MPRN and address if printed. Those personal fields leave the
 *      browser only if the visitor books the call (they ride on that request).
 *   4. Anonymous figures (supplier, rates, standing charge, units, the bill
 *      as a monthly figure) go to AISolar's bill dataset, with no name,
 *      address, Eircode, MPRN, image or lead reference
 *      (docs/memory/12-the-bill-dataset.md).
 *
 * The peak line (8 Nov 2026): on a smart tariff the bill prints a separate
 * peak rate and peak units (often 5pm to 7pm). Both come back as printed or
 * null, as extra fields beside the contract's (BillRead in read.ts), so the
 * page can make the battery case from the homeowner's own bill. They are not
 * added to the anonymous observation, whose shape AISolar's ingest owns.
 *
 * STUB mode (INTAKE_CONTRACT_MODE=stub, never production): every file is
 * checked for size and type and discarded unread. Nothing goes to OpenRouter
 * or AISolar. The answer is a fixture chosen by the si_stub_scenario cookie.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Under Vercel's 4.5 MB body limit, so this route's own answer is what the homeowner sees (M9):
// each part and all parts together are capped in readBillFiles.
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);
const READ_TIMEOUT_MS = 45_000;

// Best-effort per-IP throttle, per serverless instance. Each read costs a
// vision call, so it stays tight.
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60_000;
const rateLimitHits = new Map<string, number[]>();

function clientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (rateLimitHits.get(ip) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  hits.push(now);
  rateLimitHits.set(ip, hits);
  if (rateLimitHits.size > 5000) rateLimitHits.clear();
  return hits.length > RATE_LIMIT_MAX;
}

const answer = (body: AnalyserResponse, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } });
const fail = (reason: AnalyserFailure, status: number, partial: Partial<AnalyserRead> | null = null) => answer({ ok: false, reason, partial }, status);

/** The fields worth carrying to the manual side when a read cannot be priced. */
function partialOf(read: AnalyserRead): Partial<AnalyserRead> | null {
  const out: Partial<AnalyserRead> = {};
  for (const [k, v] of Object.entries(read)) if (v !== null) (out as Record<string, unknown>)[k] = v;
  return Object.keys(out).length ? out : null;
}

export async function POST(request: Request) {
  if (isRateLimited(clientIp(request))) return fail('rate_limited', 429);

  let form: FormData | null = null;
  try {
    form = await request.formData();
  } catch {
    form = null;
  }
  // An empty type is taken only when the magic bytes say PDF, JPEG, PNG or HEIC (M9), never assumed JPEG.
  const got = await readBillFiles(form, TYPES);
  if (!got.ok) {
    if (got.reason === 'none') return fail('unreadable', 400);
    if (got.reason === 'wrong_type') return fail('wrong_type', 415);
    // Too many parts never comes from the page (it stops at four): the contract has no word for it, so it is "too big".
    return fail('too_big', 413);
  }
  const files = got.files;

  if (intakeMode() === 'stub') {
    // The bytes are not read, not kept and not sent anywhere.
    const scenario = scenarioOf(request) || 'default';
    await sleep(scenario === 'bill_timeout' ? 3000 : scenario === 'bill_slow' ? 13_500 : 1800);
    const f = STUB_FAILURES[scenario];
    if (f) return fail(f.reason, f.status, f.partial);
    return answer({ ok: true, read: STUB_READS[scenario] ?? STUB_READS.default });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return fail('offline', 503);

  // Every part in one call: a PDF as a file part, an image as an image part.
  const parts = billParts(files);

  let content = '';
  try {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://solarirelandgroup.ie',
        'X-Title': 'Solar Ireland Bill Analyser',
      },
      body: JSON.stringify({ ...modelFields('bill'), temperature: 0, messages: [{ role: 'user', content: [{ type: 'text', text: ANALYSER_PROMPT + combineNote(files.length) }, ...parts] }] }),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (res.status === 429) return fail('rate_limited', 429);
    if (!res.ok) {
      console.error('[analyse-bill] reader answered', res.status);
      return fail('offline', 503);
    }
    const data = (await res.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
    content = data?.choices?.[0]?.message?.content || '';
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    console.error('[analyse-bill] reader failed:', timedOut ? 'timeout' : 'network');
    return timedOut ? fail('timeout', 504) : fail('offline', 503);
  }

  const m = content.match(/\{[\s\S]*\}/);
  let raw: unknown = null;
  try {
    raw = m ? JSON.parse(m[0]) : null;
  } catch {
    raw = null;
  }
  if (!raw) return fail('unreadable', 200);

  const read = toAnalyserRead(raw);
  // Several bills back to back: the year from all of them, worked out here (never labelled as printed).
  if (files.length > 1 && read.annualKwhSource !== 'bill') {
    const year = combinedAnnual(raw, read.days ?? 0);
    if (year !== null) {
      read.annualKwh = year;
      read.annualKwhSource = 'worked_out';
    }
  }
  if (isNotABill(raw, read)) return fail('not_bill', 200);
  if (!canPrice(read)) return fail('unreadable', 200, partialOf(read));

  // Anonymous, and deliberately not awaited: the visitor never waits for our bookkeeping.
  void recordObservation(anonymousOf(read));
  return answer({ ok: true, read });
}

/**
 * One anonymous reading to the platform (docs/memory/12-the-bill-dataset.md).
 * A fixed set of coarse figures: no name, email, phone, MPRN, Eircode,
 * address, image or lead reference, and no timestamp. Silent by design.
 */
async function recordObservation(o: ReturnType<typeof anonymousOf>): Promise<void> {
  const ingestUrl = process.env.AISOLAR_INGEST_URL;
  const sourceKey = process.env.AISOLAR_SOURCE_KEY;
  if (!ingestUrl || !sourceKey) return;
  const url = ingestUrl.replace(/ingest-lead\/?$/, 'ingest-bill-observation');
  if (url === ingestUrl) return;
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-source-key': sourceKey },
      body: JSON.stringify({ source: 'bill_upload', ...o }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Never surfaces. A dropped observation costs a row, not a customer.
  }
}
