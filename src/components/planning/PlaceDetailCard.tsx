"use client";
import { useState } from "react";
import { CONFIDENCE_LABEL, practicalInfo } from "@/data/practical-info";
import { SERVICE_ANIMAL_NOTE, goodToKnow } from "@/data/facilities";
import { findPlace } from "@/data/san-diego-places";
import { waitScenarios } from "@/services/planning/intelligence/feasibility";
import type { Place } from "@/types/place";
import type { TripStop } from "@/types/trip";
import { formatClock } from "@/lib/time";
import { bestInsertPosition } from "@/services/planning/demo-planner";
import { scheduleFor, useTripStore } from "@/store/trip-store";
import { IconClose, IconDoubleChevron, IconParking } from "../icons";
import { PhotoGallery, PhotoTile, usePhotos } from "../places/PlacePhoto";
import { OrderDialog } from "../itinerary/OrderDialog";

const CATEGORY_LABEL: Record<string, string> = {
  beach: "Beach",
  sunset: "Scenic viewpoint",
  scenic: "Scenic viewpoint",
  italian: "Italian restaurant",
  restaurant: "Restaurant",
  coffee: "Coffee shop",
  shopping: "Shopping",
  park: "Park",
  museum: "Museum",
  home: "Home",
};

/**
 * Place detail: a calm, two-level card, read top to bottom.
 *   compact  — name, arrival · duration, type · price, hours, one photo.
 *   expanded — name → one large photo (others behind "+N") → arrival · duration → type · price →
 *              why it's in the trip → practical facts (hours, rating, address, parking) → actions → source.
 * Ratings, hours and photos are shown only when a source provides them (Google or labelled demo data).
 */
export function PlaceDetailCard() {
  const detail = useTripStore((s) => s.detail);
  const draft = useTripStore((s) => s.draft);
  const trip = useTripStore((s) => s.trip);
  const routes = useTripStore((s) => s.routes);
  const parkingPlaceId = useTripStore((s) => s.parkingPlaceId);
  const mode = useTripStore((s) => s.mode);
  useTripStore((s) => s.placesRev); // re-render when Google details arrive
  const detailError = useTripStore((s) => (s.detail ? s.placeErrors[s.detail.placeId] : undefined));
  const parking = useTripStore((s) => (s.detail ? s.parkingSpots[s.detail.placeId] : undefined));
  const { closeDetail, setDetailExpanded, toggleParking, openPicker, applyDraftOp, startEditing } = useTripStore.getState();
  const [ordering, setOrdering] = useState(false);
  const photoCount = usePhotos(detail ? findPlace(detail.placeId) : undefined).length;
  if (!detail || mode === "SIMULATED_NAVIGATION") return null;
  const place = findPlace(detail.placeId);
  if (!place) return null;
  const live = place.source === "google";
  const loadingDetails = live && !place.detailsLoaded && !detailError;
  const T = draft?.trip ?? trip;
  const stop = T.stops.find((s) => s.placeId === place.id);
  const stopIndex = stop ? T.stops.indexOf(stop) : -1;
  const sched = stop ? scheduleFor({ routes }, T)?.entries.find((e) => e.stopId === stop.id) : undefined;
  const expanded = detail.expanded;
  const typeLabel = place.typeLabel ?? CATEGORY_LABEL[place.category];
  const parkingOn = parkingPlaceId === place.id;
  const price = place.priceLevel ?? place.priceNote;

  const title = (
    <header className="pd-title">
      <h2>{place.name}</h2>
      <button className="icon-btn pd-close" aria-label="Close details" onClick={closeDetail}>
        <IconClose />
      </button>
    </header>
  );
  const when = stop && (
    <p className="pd-when">
      {sched && <span className="pd-when__arrive">Arrive {formatClock(sched.arriveMinutes)}</span>}
      {sched && (
        <span className="dot" aria-hidden>
          ·
        </span>
      )}
      <span>{stop.plannedDurationMinutes} min</span>
      <span className="pd-when__stop">Stop {stopIndex + 1}</span>
    </p>
  );
  const kind = [typeLabel, price].filter(Boolean).join(" · ");
  const kindLine = kind ? <p className="pd-kind">{kind}</p> : null;
  const ratingText =
    place.rating !== undefined
      ? `${place.rating.toFixed(1)} ★ · ${live ? (place.userRatingCount !== undefined ? `${place.userRatingCount.toLocaleString("en-US")} Google reviews` : "Google rating") : "demo rating"}`
      : live
        ? loadingDetails
          ? "Loading Google details…"
          : detailError
            ? "Details unavailable"
            : "No Google rating"
        : null;

  const hoursText = place.hours?.label ?? (loadingDetails ? "Loading…" : "Hours unavailable");

  return (
    <section className={`place-detail glass-detail ${expanded ? "is-expanded" : ""}`} aria-label={`${place.name} details`}>
      {expanded ? (
        <>
          {title}
          <PhotoGallery place={place} variant="hero" />
          {!stop && when}
          {kindLine}
          {stop?.reason && <p className="pd-why">{stop.reason}</p>}
          {live && place.description && <p className="pd-desc">{place.description}</p>}
          <dl className="pd-facts">
            <div>
              <dt>Hours</dt>
              <dd>
                {live && place.weekdayHours ? (
                  <details className="pd-week">
                    <summary>{hoursText}</summary>
                    <ul>
                      {place.weekdayHours.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  </details>
                ) : (
                  hoursText
                )}
              </dd>
            </div>
            {ratingText && (
              <div>
                <dt>Rating</dt>
                <dd>{ratingText}</dd>
              </div>
            )}
            <div>
              <dt>Address</dt>
              <dd>{place.address ?? "Address unavailable"}</dd>
            </div>
            {place.parkingInfo && (
              <div>
                <dt>Parking</dt>
                <dd>{place.parkingInfo}</dd>
              </div>
            )}
          </dl>
          <GoodToKnow place={place} />
          <PracticalFacts place={place} stop={stop} />
          {detailError && (
            <p className="pd-blocker" role="alert">
              Google details blocked: {detailError.message} <em>{detailError.fix}</em>
            </p>
          )}
          {live && parkingOn && parking !== undefined && (
            <p className="pd-status">
              {parking === "loading"
                ? "Searching Google Places for parking nearby…"
                : Array.isArray(parking)
                  ? parking.length
                    ? `${parking.length} parking places from Google Maps on the map · availability not known`
                    : "Google Places lists no parking within about 2 km."
                  : `Parking search failed: ${parking.error}`}
            </p>
          )}
          <div className="pd-actions">
            {stop ? (
              <>
                <button className="pd-action" onClick={() => openPicker({ kind: "replace", stopId: stop.id })} disabled={!!stop.constraint?.locked} title={stop.constraint?.locked ? "Required stop — change it from Edit Trip" : undefined}>
                  Replace
                </button>
                <button
                  className="pd-action pd-action--danger"
                  onClick={() => {
                    startEditing();
                    applyDraftOp({ type: "REMOVE_STOP", stopId: stop.id });
                    closeDetail();
                  }}
                >
                  Remove
                </button>
              </>
            ) : (
              <button
                className="pd-action pd-action--primary"
                onClick={() => {
                  startEditing();
                  applyDraftOp({ type: "ADD_STOP", placeId: place.id, position: bestInsertPosition(T, place.id) });
                  closeDetail();
                }}
              >
                Add to trip
              </button>
            )}
            <button className={`pd-action ${parkingOn ? "is-on" : ""}`} onClick={() => toggleParking(place.id)} aria-pressed={parkingOn}>
              <IconParking /> {parkingOn ? "Hide parking" : "Nearby parking"}
            </button>
            {place.orderable && (
              <button className="pd-action" onClick={() => setOrdering(true)}>
                Order
              </button>
            )}
          </div>
          {live ? (
            <p className="pd-note pd-note--google">
              {place.googleMapsUri && (
                <a href={place.googleMapsUri} target="_blank" rel="noopener noreferrer">
                  View on Google Maps
                </a>
              )}
              {place.websiteUri && (
                <a href={place.websiteUri} target="_blank" rel="noopener noreferrer">
                  Website
                </a>
              )}
              <span>{place.description ? "Summary, hours and photos from Google Maps" : "Listing data from Google Maps"}</span>
            </p>
          ) : (
            <p className="pd-note">
              Offline preview · rating, hours and price are demo data
              {place.photos?.[0]?.source === "commons" && " · photo from Wikimedia Commons (free license, credited on the photo)"}
              {place.photos?.[0]?.source === "google" && " · photos from Google Maps"}
            </p>
          )}
          <button className="pd-toggle" aria-label="Show less" onClick={() => setDetailExpanded(false)}>
            <IconDoubleChevron up />
          </button>
        </>
      ) : (
        <>
          {title}
          <div className="pd-compact">
            <div className="pd-compact__text">
              {when}
              {kindLine}
              <p className="pd-line">{hoursText}</p>
              <GoodToKnow place={place} compact />
            </div>
            {photoCount > 0 && (
              <button className="pd-compact__photo" onClick={() => setDetailExpanded(true)} aria-label={`Show photos and details of ${place.name}`}>
                <PhotoTile place={place} compact attribution />
              </button>
            )}
          </div>
          {live && <p className="pd-gattr">Google Maps</p>}
          <button className="pd-toggle" aria-label="Show more" onClick={() => setDetailExpanded(true)}>
            <IconDoubleChevron />
          </button>
        </>
      )}
      {ordering && <OrderDialog place={place} onClose={() => setOrdering(false)} />}
    </section>
  );
}

/**
 * Good to Know: only the 2–3 facts that matter for THIS group (dog, toddler, little walking…).
 * Unknown stays "Not confirmed" — never turned into a "no". Hidden when no needs are known.
 */
function GoodToKnow({ place, compact }: { place: Place; compact?: boolean }) {
  const needs = useTripStore((s) => s.tripContext?.needs);
  const [all, setAll] = useState(false);
  const facts = goodToKnow(place, needs);
  if (!facts.length) return null;
  const label = (f: (typeof facts)[number]) => (f.confidence === "unknown" ? "Not confirmed" : f.value);
  const src = (f: (typeof facts)[number]) =>
    f.sourceShort
      ? f.confidence === "reported"
        ? `reported by ${f.sourceShort} — not confirmed`
        : f.sourceShort
      : f.confidence === "verified"
        ? "Google Maps"
        : f.confidence === "demo"
          ? "demo data"
          : f.confidence === "estimated"
            ? "estimate"
            : "";
  if (compact) {
    const f = facts[0];
    return (
      <p className={`pd-line pd-gtk-line${f.confidence !== "unknown" && f.ok === false ? " is-conflict" : ""}`}>
        {f.label}: {label(f)}
      </p>
    );
  }
  const shown = all ? facts : facts.slice(0, 3);
  const info = practicalInfo(place);
  const link = place.websiteUri ?? info.bookingUrl?.value;
  return (
    <section className="pd-gtk" aria-label="Good to know">
      <h3>Good to know</h3>
      <dl className="pd-facts">
        {shown.map((f) => (
          <div key={f.key}>
            <dt>{f.label}</dt>
            <dd className={f.confidence !== "unknown" && f.ok === false ? "is-conflict" : f.confidence === "unknown" ? "is-unknown" : ""}>
              {label(f)}
              {src(f) && <span className="pd-src">{src(f)}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {facts.length > 3 && (
        <button className="tp-why" onClick={() => setAll((v) => !v)}>
          {all ? "Less" : `${facts.length - 3} more`}
        </button>
      )}
      {needs?.dog && <p className="pd-src">{SERVICE_ANIMAL_NOTE}</p>}
      {link && (
        <a className="pd-link" href={link} target="_blank" rel="noopener noreferrer">
          Confirm with the venue
        </a>
      )}
    </section>
  );
}

const RESERVATION_LABEL = {
  NOT_REQUIRED: "No booking needed",
  RECOMMENDED: "Booking recommended",
  REQUIRED: "Booking required",
  UNKNOWN: "Booking: unknown",
} as const;

/**
 * Tickets, prices, booking and waits — each with where it came from. Nothing here is live: there is no
 * ticketing or queue integration, so availability is never claimed and waits are planning scenarios.
 */
function PracticalFacts({ place, stop }: { place: Place; stop?: TripStop }) {
  const setStopQueue = useTripStore((s) => s.setStopQueue);
  const info = practicalInfo(place);
  const wait = stop ? waitScenarios(stop) : info.wait.value ? { ...info.wait.value, confidence: info.wait.confidence, source: info.wait.source } : null;
  const reservation = info.reservation.value ?? "UNKNOWN";
  const costs = info.costs.filter((c) => c.max > 0);
  const free = info.costs.length > 0 && !costs.length;
  return (
    <dl className="pd-facts pd-facts--practical">
      <div>
        <dt>Price</dt>
        <dd>
          {costs.length ? (
            costs.map((c) => (
              <span key={c.label} className="pd-cost">
                {c.label} {c.min === c.max ? `$${c.min}` : `$${c.min}–${c.max}`}
                {c.per === "person" ? "/person" : " per vehicle, shared"}
              </span>
            ))
          ) : free ? (
            "Free entry"
          ) : (
            "Unknown"
          )}
          {info.costs.length > 0 && (
            <span className="pd-src">
              {CONFIDENCE_LABEL[info.costs[0].confidence]} · {info.costs[0].source}
            </span>
          )}
        </dd>
      </div>
      <div>
        <dt>Booking</dt>
        <dd>
          {RESERVATION_LABEL[reservation]}
          {info.ticketRequired.value && " · ticket required"}
          {info.reservation.note && <span className="pd-src">{info.reservation.note}</span>}
          {reservation !== "NOT_REQUIRED" && <span className="pd-src">Availability not checked</span>}
          {info.bookingUrl?.value && (
            <a className="pd-link" href={info.bookingUrl.value} target="_blank" rel="noopener noreferrer">
              Official site
            </a>
          )}
        </dd>
      </div>
      <div>
        <dt>Wait</dt>
        <dd>
          {wait ? (
            wait.confidence === "user_provided" ? (
              `About ${wait.expected} min (your estimate)`
            ) : wait.high === 0 ? (
              "No entry queue expected"
            ) : (
              <>
                {wait.low}–{wait.high} min, about {wait.expected} min expected
                <span className="pd-src">Planning scenarios, not a live measurement · {CONFIDENCE_LABEL[wait.confidence]}</span>
              </>
            )
          ) : (
            "Unknown — no queue data"
          )}
          {stop && (
            <label className="pd-queue">
              Your estimate
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={240}
                step={5}
                placeholder="min"
                defaultValue={stop.queueSource === "user" ? stop.queueMinutes : undefined}
                onBlur={(e) => {
                  if (e.target.value !== "") setStopQueue(stop.id, Number(e.target.value));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                aria-label={`Your queue estimate for ${place.name}, in minutes`}
              />
              min
            </label>
          )}
        </dd>
      </div>
      {stop?.constraint && (
        <div>
          <dt>Required</dt>
          <dd>
            {stop.constraint.label ?? stop.constraint.purpose}
            {stop.constraint.scheduledMinutes !== undefined
              ? ` at ${formatClock(stop.constraint.scheduledMinutes)}, arrive ${stop.constraint.bufferMinutes} min early`
              : " — time not set"}
            {stop.constraint.locked ? " · locked" : " · unlocked"}
            {stop.constraint.assumptions.map((a) => (
              <span key={a} className="pd-src">
                {a}
              </span>
            ))}
          </dd>
        </div>
      )}
    </dl>
  );
}
