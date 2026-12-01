/**
 * More than one bill photo in one read (Cal, 1 Dec 2026: "whoever is
 * uploading a bill to be instructed to take more pictures either of more
 * bills for a more accurate reading and the back of the bill for as many
 * data points as possible").
 *
 * Both bill routes (/api/analyse-bill and /api/intake/bill) take up to
 * MAX_BILL_FILES parts named "bill" (a single "bill" still works exactly as
 * before), check every part on its own (size and type, magic bytes when the
 * browser sent no type), cap the whole request under Vercel's body limit, and
 * send every part to the reader in ONE call, so the model sees the front, the
 * back and any other bill side by side.
 *
 * Server only in practice (the routes), but pure: no env, no network.
 */
import { billFileType, MAX_UPLOAD_BYTES } from './upload';

/** The most photos (or PDFs) one read takes. The page offers no more than this. */
export const MAX_BILL_FILES = 4;
/** All parts together: the same cap as one file, so the request stays under Vercel's 4.5 MB. */
export const MAX_TOTAL_BYTES = MAX_UPLOAD_BYTES;

export type BillFile = { mime: string; bytes: Buffer };

export type BillFilesResult =
  | { ok: true; files: BillFile[] }
  | { ok: false; reason: 'none' | 'too_many' | 'too_big' | 'wrong_type' };

/** Every "bill" part of a multipart form, checked. Order kept: the page sends the first photo first. */
export async function readBillFiles(form: FormData | null, allowed: Set<string>): Promise<BillFilesResult> {
  const parts = form ? form.getAll('bill').filter((p): p is File => typeof p === 'object' && p !== null && typeof (p as File).arrayBuffer === 'function') : [];
  const files = parts.filter((f) => f.size > 0);
  if (!files.length) return { ok: false, reason: 'none' };
  if (files.length > MAX_BILL_FILES) return { ok: false, reason: 'too_many' };
  let total = 0;
  for (const f of files) {
    if (f.size > MAX_UPLOAD_BYTES) return { ok: false, reason: 'too_big' };
    total += f.size;
  }
  if (total > MAX_TOTAL_BYTES) return { ok: false, reason: 'too_big' };
  const out: BillFile[] = [];
  for (const f of files) {
    const mime = await billFileType(f, allowed);
    if (!mime) return { ok: false, reason: 'wrong_type' };
    const bytes = Buffer.from(await f.arrayBuffer());
    if (bytes.length === 0) return { ok: false, reason: 'none' };
    out.push({ mime, bytes });
  }
  if (out.reduce((n, f) => n + f.bytes.length, 0) > MAX_TOTAL_BYTES) return { ok: false, reason: 'too_big' };
  return { ok: true, files: out };
}

/** The OpenRouter content parts: a PDF as a file part, an image as an image part. */
export function billParts(files: BillFile[]): Record<string, unknown>[] {
  return files.map((f, i) =>
    f.mime === 'application/pdf'
      ? { type: 'file', file: { filename: files.length > 1 ? `bill-${i + 1}.pdf` : 'bill.pdf', file_data: `data:application/pdf;base64,${f.bytes.toString('base64')}` } }
      : { type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.bytes.toString('base64')}` } },
  );
}

/**
 * Added to the reader's prompt when more than one part is sent. One photo
 * gets the prompt exactly as it was, so a single upload reads the same as
 * before this change.
 *
 * The yearly figure across several bills is NOT asked of the model as a sum
 * it would label "printed": it returns the dates and units the bills cover
 * together (combinedStart, combinedEnd, combinedKwh), and the server works
 * the year out from those (combinedAnnual below), tagged as worked out.
 */
export function combineNote(count: number): string {
  if (count <= 1) return '';
  return `

You have ${count} images or files. They may be the front and back of one bill, several pages of one bill, and/or more than one bill for the same home. Read them together as one account:
- Rates (unit rate, night rate, peak rate, standing charge), the supplier and the bill total: from the most recent bill.
- periodStart, periodEnd, amountDueEur and the kWh fields: the most recent bill's own figures, as printed on it.
- The day and night split, the standing charge and the MPRN are often on the back of the bill: use them wherever they appear.
- If two bills disagree, use the most recent bill. Never invent a figure that is not printed on one of them.
Also add these three fields to the JSON:
  "combinedStart": "the earliest billing period start date across all the bills, YYYY-MM-DD, or null if there is only one bill",
  "combinedEnd": "the latest billing period end date across all the bills, YYYY-MM-DD, or null if there is only one bill",
  "combinedKwh": "the total kWh used across all the bills added together, ONLY if their billing periods run back to back with no gap and no overlap, else null"`;
}

/**
 * The yearly use worked out from several bills together, when the reader
 * found back-to-back periods. Null unless they cover more days than the one
 * bill (minDays), so it only ever improves on one bill scaled up.
 */
export function combinedAnnual(raw: unknown, minDays: number): number | null {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN);
  const a = day(r.combinedStart);
  const b = day(r.combinedEnd);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  const days = Math.round((b - a) / 86_400_000) + 1;
  if (days <= minDays || days > 800) return null;
  const k = typeof r.combinedKwh === 'number' ? r.combinedKwh : typeof r.combinedKwh === 'string' ? Number(r.combinedKwh.replace(/[,\s]/g, '')) : NaN;
  if (!Number.isFinite(k) || k < 1 || k > 10_000_000) return null;
  const annual = Math.round((k * 365) / days);
  return annual >= 100 && annual <= 10_000_000 ? annual : null;
}
