/**
 * The bill photos a homeowner gathers before one read (Cal, 1 Dec 2026: more
 * pictures, the back of the bill and more bills, for as many data points as
 * possible). Shared by the Bill Analyser and the intake's "add my bill".
 *
 * Browser side. Every photo is shrunk before it leaves the phone (long edge
 * 1600 px, JPEG), so four photos stay well under Vercel's 4.5 MB request
 * limit. A PDF is sent as it is, under the existing cap. Extra photos
 * sharpen the read and never block it: one photo still goes straight through.
 */
import { MAX_UPLOAD_BYTES } from './upload';

/** The most one read takes (the routes refuse more: src/lib/intake/billFiles.ts). */
export const MAX_BILL_PHOTOS = 4;
/** All photos together stay under this (the same cap the server checks). */
export const MAX_BILL_TOTAL = MAX_UPLOAD_BYTES;
/** Long edge of a photo after shrinking, in px. Bill print stays sharp at this size. */
export const BILL_LONG_EDGE = 1600;
const QUALITY = 0.82;

/** The words the page shows (kept here so both uploaders say the same thing). */
export const BILL_PHOTO_COPY = {
  backTitle: 'Now the back of the bill',
  backLine: 'The day and night split, standing charge and MPRN are often there.',
  anotherTitle: 'Add another bill',
  anotherLine: 'A second bill gives a more accurate yearly figure.',
  full: 'That is the most we read at once.',
  tooBigTogether: 'Together these are too big to send. Remove one, or use photos instead of a PDF.',
} as const;

export type BillPhoto = { id: string; file: File; url: string | null; pdf: boolean };

export function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/** A bill we can take: an image, a PDF, or a file whose name says so. */
export function isBillFile(file: File): boolean {
  return /^image\//.test(file.type) || file.type === 'application/pdf' || /\.(pdf|jpe?g|png|webp|heic|heif)$/i.test(file.name);
}

export function totalBytes(files: { file: File }[]): number {
  return files.reduce((n, p) => n + p.file.size, 0);
}

/** What the page needs to draw a photo: tested with fakes, in a browser the real ones. */
export type ShrinkEnv = {
  decode: (file: File) => Promise<{ width: number; height: number; close?: () => void }>;
  encode: (bmp: { width: number; height: number }, width: number, height: number, quality: number) => Promise<Blob | null>;
};

const browserEnv = (): ShrinkEnv | null => {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
  return {
    decode: (file) => createImageBitmap(file),
    encode: (bmp, width, height, quality) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return Promise.resolve(null);
      ctx.drawImage(bmp as ImageBitmap, 0, 0, width, height);
      return new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    },
  };
};

/**
 * A photo shrunk to a long edge of 1600 px as JPEG. A PDF, a GIF, or a photo
 * the browser cannot decode (HEIC on some browsers) comes back as it was; the
 * size cap still applies to it. A small photo already under the edge is kept
 * unless it is HEIC (the reader takes JPEG more surely).
 */
export async function shrinkBillPhoto(file: File, env: ShrinkEnv | null = browserEnv()): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || !env) return file;
  const heic = file.type === 'image/heic' || file.type === 'image/heif';
  try {
    const bmp = await env.decode(file);
    const scale = Math.min(1, BILL_LONG_EDGE / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 900_000 && !heic) {
      bmp.close?.();
      return file;
    }
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const blob = await env.encode(bmp, w, h, QUALITY);
    bmp.close?.();
    if (!blob || (!heic && blob.size >= file.size)) return file;
    const name = (file.name || 'bill').replace(/\.[a-z0-9]+$/i, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  } catch {
    return file;
  }
}

/**
 * Which hint rows to offer under the photos. The back of the bill only after
 * one photo (a PDF from the supplier already has it); another bill until the
 * fourth.
 */
export function billPhotoHints(photos: { pdf: boolean }[]): { back: boolean; another: boolean; full: boolean } {
  const n = photos.length;
  return {
    back: n === 1 && !photos[0].pdf,
    another: n >= 1 && n < MAX_BILL_PHOTOS,
    full: n >= MAX_BILL_PHOTOS,
  };
}

let seq = 0;
export function photoId(): string {
  seq += 1;
  return `p${Date.now().toString(36)}${seq}`;
}
