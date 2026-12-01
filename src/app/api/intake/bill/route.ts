import { gate, json } from '@/lib/intake/http';
import { liveMode } from '@/lib/intake/mode';
import { liveConfig } from '@/lib/intake/live/config';
import { readBillWithVision, toBillRead } from '@/lib/intake/live/billRead';
import { scenarioOf, sleep } from '@/lib/intake/stub/state';
import type { BillReadResponse, IntakeConfig } from '@/lib/intake/contract';
import { readBillFiles } from '@/lib/intake/billFiles';

/**
 * POST /api/intake/bill  (multipart, field "bill", up to four of them since
 * 1 Dec 2026: the front and back of a bill and/or more bills, read together
 * in one call. One part reads exactly as before.)
 *
 * The "make it exact" bill photo read. Stands in for analyse-bill v2
 * (backend-spec 1.8: read only, unread fields come back null, never a default).
 *
 * LIVE: only when AISolar's Settings say the reader is on. The photo is read
 * by the site's vision model (lib/intake/live/billRead.ts) and nothing is kept
 * on this server: no file, no log, no copy. A read with no amount and no
 * yearly use answers "unreadable", so the homeowner types it instead.
 *
 * STUB: every image is checked for type and size and then discarded unread. It
 * is not stored, not logged and not sent anywhere: no vision model, no
 * AISolar bill observation. The answer is a fixed two-month bill.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);

export async function POST(request: Request) {
  const env = liveMode();
  // Each live read costs a vision call: a tighter limit than the stub's.
  const blocked = gate(request, env ? 6 : 20);
  if (blocked) return blocked;

  let form: FormData | null = null;
  try {
    form = await request.formData();
  } catch {
    form = null;
  }
  // Each part and all parts together under the cap (M9); an empty type is taken only when the magic bytes say PDF, JPEG, PNG or HEIC.
  const got = await readBillFiles(form, TYPES);
  if (!got.ok) {
    if (got.reason === 'none') return json({ ok: false, reason: 'unreadable' } satisfies BillReadResponse, 400);
    if (got.reason === 'wrong_type') return json({ ok: false, reason: 'wrong_type' } satisfies BillReadResponse, 415);
    // Too many parts never comes from the page (it stops at four): the contract's nearest word is too_large.
    return json({ ok: false, reason: 'too_large' } satisfies BillReadResponse, 413);
  }

  if (env) {
    const cfg = await liveConfig(env, request);
    const config = cfg.status === 200 ? (cfg.body as IntakeConfig) : null;
    if (!config || !config.bill.readerEnabled) return json({ ok: false, reason: 'unavailable' } satisfies BillReadResponse);
    const v = await readBillWithVision(got.files);
    if (!v.ok) return json({ ok: false, reason: v.reason } satisfies BillReadResponse);
    const read = toBillRead(v.raw, config.estimate.suppliers.map((s) => s.name));
    if (read.amountEur == null && read.annualKwh == null) return json({ ok: false, reason: 'unreadable' } satisfies BillReadResponse);
    return json({ ok: true, read } satisfies BillReadResponse);
  }

  await sleep(1600);
  if (scenarioOf(request) === 'bill_unreadable') return json({ ok: false, reason: 'unreadable' } satisfies BillReadResponse);

  return json({
    ok: true,
    read: {
      amountEur: 284,
      period: 'two_months',
      supplier: 'Electric Ireland',
      annualKwh: 4380,
      unitRateEur: 0.3804,
      standingChargeAnnualEur: 251,
      dayKwh: 2628,
      nightKwh: 1752,
    },
  } satisfies BillReadResponse);
}
