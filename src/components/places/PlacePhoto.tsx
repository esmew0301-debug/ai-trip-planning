"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Place, PlacePhoto as Photo } from "@/types/place";

/**
 * One photo tile. Google photos load through /api/places/photo (server key, fresh photo name) and
 * always show their author attribution. Places without photos get an explicit "no photo" state —
 * never an unrelated or generic image.
 */
/** Photo URLs that failed to load in this session: every view drops them, so no empty box is left behind. */
const FAILED = new Set<string>();
const listeners = new Set<() => void>();
const markFailed = (src: string) => {
  if (FAILED.has(src)) return;
  FAILED.add(src);
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
let failedRev = 0;
listeners.add(() => failedRev++);

/** The place's photos that can actually be shown (re-renders when one fails to load). */
export function usePhotos(place: Place | undefined): Photo[] {
  useSyncExternalStore(subscribe, () => failedRev, () => 0);
  return (place?.photos ?? []).filter((p) => !FAILED.has(p.src));
}

/**
 * One photo tile, or nothing. Google photos load through /api/places/photo (server key, fresh photo
 * name) and always show their author attribution. No photo → no tile (callers keep their layout).
 */
export function PhotoTile({ place, i = 0, compact = false, attribution = true, className = "" }: { place: Place; i?: number; compact?: boolean; attribution?: boolean; className?: string }) {
  const photo = usePhotos(place)[i];
  if (!photo) return null;
  return <PhotoImg photo={photo} compact={compact} attribution={attribution} className={className} />;
}

function Credit({ photo }: { photo: Photo }) {
  if (photo.source === "supplied") return <figcaption className="photo-tile__credit">Supplied photo</figcaption>;
  if (photo.source === "commons") {
    const a = photo.attributions[0];
    return (
      <figcaption className="photo-tile__credit">
        <a href={a?.uri} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
          {a?.displayName ?? "Wikimedia Commons"}
        </a>
        {photo.license && (
          <>
            {" · "}
            {photo.license.uri ? (
              <a href={photo.license.uri} target="_blank" rel="noopener noreferrer license" onClick={(e) => e.stopPropagation()}>
                {photo.license.name}
              </a>
            ) : (
              photo.license.name
            )}
          </>
        )}
      </figcaption>
    );
  }
  if (!photo.attributions.length) return null;
  const a = photo.attributions[0];
  return (
    <figcaption className="photo-tile__credit">
      {a.uri ? (
        <a href={a.uri} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
          {a.displayName}
        </a>
      ) : (
        <span>{a.displayName}</span>
      )}
    </figcaption>
  );
}

function PhotoImg({ photo, compact, attribution, className, size }: { photo: Photo; compact: boolean; attribution: boolean; className?: string; size?: number }) {
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const src = size && photo.source === "google" ? photo.src.replace(/([?&]w=)\d+/, `$1${size}`) : photo.src;
  return (
    <figure className={`photo-tile photo-tile--photo is-${state} ${compact ? "photo-tile--compact" : ""} ${className ?? ""}`} data-photo-source={photo.source}>
      {state !== "error" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt={photo.alt}
          loading="lazy"
          decoding="async"
          onLoad={() => setState("ok")}
          onError={() => {
            setState("error");
            markFailed(photo.src);
          }}
        />
      ) : (
        <span className="photo-tile__msg" role="img" aria-label="Photo failed to load">
          Photo failed to load
        </span>
      )}
      {attribution && <Credit photo={photo} />}
    </figure>
  );
}

/**
 * Hero photo + up to two smaller ones (the third shows "+N" when there are more). Any photo opens
 * the full gallery. Every visible photo keeps its author credit.
 */
export function PhotoGallery({ place, variant = "full" }: { place: Place; variant?: "full" | "hero" }) {
  const [open, setOpen] = useState<number | null>(null);
  const photos = usePhotos(place);
  // No usable photo: no image area at all — the details read fine without one.
  if (photos.length === 0) return null;
  const shown = variant === "hero" ? 1 : Math.min(3, photos.length);
  const more = photos.length - shown;
  return (
    <>
      <div className={`pd-photos pd-photos--${variant} pd-photos--n${shown}`} aria-label={`${photos.length} photo${photos.length === 1 ? "" : "s"} of ${place.name}`}>
        {photos.slice(0, shown).map((p, i) => (
          <button key={`${place.id}-${i}`} className={`pd-photo ${i === 0 ? "pd-photo--hero" : ""}`} onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1} of ${photos.length}`}>
            <PhotoImg photo={p} compact attribution size={i === 0 ? 1200 : 600} />
            {i === shown - 1 && more > 0 && <span className="pd-photo__more">+{more}</span>}
          </button>
        ))}
      </div>
      {open !== null && <Lightbox place={place} start={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Lightbox({ place, start, onClose }: { place: Place; start: number; onClose: () => void }) {
  const photos = usePhotos(place);
  const [i, setI] = useState(start);
  const n = photos.length;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") setI((v) => (v + 1) % n);
      if (e.key === "ArrowLeft") setI((v) => (v - 1 + n) % n);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [n, onClose]);
  const host = typeof document !== "undefined" ? document.querySelector(".screen") : null;
  if (!host) return null;
  const photo = photos[i];
  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={`Photos of ${place.name}`} onClick={onClose}>
      <div className="lightbox__stage" onClick={(e) => e.stopPropagation()}>
        <PhotoImg key={i} photo={photo} compact={false} attribution size={1600} className="lightbox__photo" />
        <div className="lightbox__bar">
          <span className="lightbox__title">{place.name}</span>
          <span className="lightbox__count">
            {i + 1} / {n}
          </span>
        </div>
        {n > 1 && (
          <>
            <button className="lightbox__nav lightbox__nav--prev" aria-label="Previous photo" onClick={() => setI((v) => (v - 1 + n) % n)}>
              ‹
            </button>
            <button className="lightbox__nav lightbox__nav--next" aria-label="Next photo" onClick={() => setI((v) => (v + 1) % n)}>
              ›
            </button>
          </>
        )}
        <button className="lightbox__close" aria-label="Close photos" onClick={onClose}>
          ×
        </button>
      </div>
    </div>,
    host,
  );
}
