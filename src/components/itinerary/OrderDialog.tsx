"use client";
import { useEffect, useRef } from "react";
import type { Place } from "@/types/place";

/** Ordering / reservations are NOT connected. This dialog says so and offers an honest external link. */
export function OrderDialog({ place, onClose }: { place: Place; onClose: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const q = encodeURIComponent(`${place.name} ${place.address ?? ""}`);
  return (
    <div className="order-dialog glass-overlay" role="dialog" aria-modal="true" aria-labelledby="order-title">
      <h3 id="order-title">Order ahead · {place.shortName ?? place.name}</h3>
      <p>Ordering and reservations aren&apos;t connected in this demo — nothing will be ordered or booked.</p>
      <p className="muted">In a production build this would hand off to the venue&apos;s ordering or reservation partner, and only after you confirm.</p>
      <div className="order-dialog__actions">
        <a className="text-btn" href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noreferrer noopener">
          Open in Google Maps ↗
        </a>
        <button ref={ref} className="chip-btn chip-btn--secondary" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
