'use client';

/**
 * The photos gathered for one bill read, with the quiet ask for more (Cal,
 * 1 Dec 2026). Small thumbnails, each with a remove; under them, the same
 * quiet photo rows the intake already uses: "Now the back of the bill" after
 * the first photo, "Add another bill" until the fourth. The host draws the
 * button that sends them, so one photo still goes straight through.
 *
 * No new card or colour: the rows are .si-photo, the thumbnails reuse the
 * reading thumbnail's box (.si-reading__thumb).
 */
import { ChevronRight, FileText, Plus, RotateCcw, X } from 'lucide-react';
import { BILL_PHOTO_COPY, billPhotoHints, type BillPhoto } from '@/lib/intake/billPhotos';

export function BillPhotoTray({
  photos,
  onAdd,
  onRemove,
  note,
}: {
  photos: BillPhoto[];
  /** Opens the file picker; `back` says which row asked, for analytics. */
  onAdd: (why: 'back' | 'another') => void;
  onRemove: (id: string) => void;
  /** A quiet line under the photos, e.g. a file that would make the send too big. */
  note?: string | null;
}) {
  const hints = billPhotoHints(photos);
  return (
    <div className="si-shots" data-bill-tray="" data-count={photos.length}>
      <ul className="si-shots__row" aria-label={photos.length === 1 ? '1 photo of your bill' : `${photos.length} photos of your bills`}>
        {photos.map((p, i) => (
          <li key={p.id} className="si-reading__thumb si-shots__thumb">
            {p.url ? <img src={p.url} alt="" /> : <FileText size={22} aria-hidden="true" />}
            <button type="button" className="si-shots__remove" onClick={() => onRemove(p.id)} aria-label={`Remove ${p.pdf ? 'PDF' : 'photo'} ${i + 1}`} data-bill-remove="">
              <X size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {note ? (
        <p className="si-small si-shots__note" role="status">
          {note}
        </p>
      ) : null}
      {hints.back || hints.another ? (
        <div className="si-shots__asks">
          {hints.back ? (
            <button type="button" className="si-photo" onClick={() => onAdd('back')} data-bill-add="back">
              <span className="si-photo__icon" aria-hidden="true">
                <RotateCcw size={18} />
              </span>
              <span className="si-photo__text">
                <span className="si-photo__title">{BILL_PHOTO_COPY.backTitle}</span>
                <span className="si-photo__line">{BILL_PHOTO_COPY.backLine}</span>
              </span>
              <ChevronRight className="si-photo__chev" size={16} aria-hidden="true" />
            </button>
          ) : null}
          {hints.another ? (
            <button type="button" className="si-photo" onClick={() => onAdd('another')} data-bill-add="another">
              <span className="si-photo__icon" aria-hidden="true">
                <Plus size={18} />
              </span>
              <span className="si-photo__text">
                <span className="si-photo__title">{BILL_PHOTO_COPY.anotherTitle}</span>
                <span className="si-photo__line">{BILL_PHOTO_COPY.anotherLine}</span>
              </span>
              <ChevronRight className="si-photo__chev" size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : (
        <p className="si-small si-shots__note">{BILL_PHOTO_COPY.full}</p>
      )}
    </div>
  );
}
