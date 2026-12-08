"use client";
import { useEffect, useRef } from "react";
import type { ScheduleEntry } from "@/features/trip-editing/operations";
import { perPersonLabel, shortIssue } from "@/features/trip-editing/plan-check";
import type { StopCost } from "@/services/planning/intelligence/budget";
import type { FeasibilityIssue } from "@/types/constraints";
import { formatClock } from "@/lib/time";
import { useTripStore } from "@/store/trip-store";
import type { Place } from "@/types/place";
import type { TripStop } from "@/types/trip";
import { PhotoTile, usePhotos } from "../places/PlacePhoto";
import { reasonTags, type ReasonIcon } from "@/features/trip-editing/reason-tags";
import { CategoryIcon, IconAccessible, IconCar, IconCheck, IconClock, IconLeaf, IconLock, IconMountain, IconParking, IconPaw, IconPeople, IconSeat, IconStar, IconWalk, IconWallet } from "../icons";

const REASON_ICON: Record<ReasonIcon, (p: { size?: number }) => React.ReactNode> = {
  paw: IconPaw,
  access: IconAccessible,
  walk: IconWalk,
  people: IconPeople,
  car: IconCar,
  wallet: IconWallet,
  mountain: IconMountain,
  leaf: IconLeaf,
  seat: IconSeat,
  clock: IconClock,
  star: IconStar,
  check: IconCheck,
};

const CATEGORY: Record<string, string> = {
  coffee: "Coffee",
  beach: "Beach",
  italian: "Italian",
  restaurant: "Restaurant",
  scenic: "Viewpoint",
  sunset: "Sunset",
  shopping: "Shopping",
  park: "Park",
  museum: "Museum",
  airport: "Airport",
};

/** "Open until 7:00 PM" / "Open 24 hours" from the listed hours (catalogue hours are demo data). */
function hoursText(p: Place): string | undefined {
  const h = p.hours;
  if (!h) return undefined;
  if (h.open24h) return "Open 24 hours";
  if (h.close === undefined) return h.label;
  return h.close >= 1440 ? "Open until midnight" : `Open until ${shortClock(h.close)}`;
}

/** "10:00 PM" → "10 PM"; "9:30 PM" stays. */
const shortClock = (m: number) => formatClock(m).replace(":00 ", " ");
/** 1234 → "1.2k", 87 → "87". */
const shortCount = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace(/\.0$/, "")}k` : String(n));

type Props = {
  stop: TripStop;
  place: Place;
  index: number;
  count: number;
  editing: boolean;
  selected: boolean;
  changed: boolean;
  schedule?: ScheduleEntry;
  /** The one most important plan-check issue for this stop. */
  issue?: FeasibilityIssue;
  cost?: StopCost;
};

export function StopRow(props: Props) {
  // Itinerary changes are Greg's job: a row shows the stop, Details and Parking — no edit controls.
  const { stop, place, index, selected, changed, schedule, issue, cost } = props;
  const price = perPersonLabel(cost);
  const req = stop.constraint;
  const rowRef = useRef<HTMLLIElement | null>(null);
  const selectStop = useTripStore((s) => s.selectStop);
  const openPlaceDetail = useTripStore((s) => s.openPlaceDetail);
  const toggleParking = useTripStore((s) => s.toggleParking);
  const parkingPlaceId = useTripStore((s) => s.parkingPlaceId);
  const removeParking = useTripStore((s) => s.removeParking);
  const tripContext = useTripStore((s) => s.tripContext);
  const preferences = useTripStore((s) => s.preferences);

  useEffect(() => {
    if (selected) rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);

  const highlight = selected || changed;
  const live = place.source === "google";
  const hasPhoto = usePhotos(place).length > 0;
  // What this stop is: the user's step ("Seafood dinner"), the required purpose, or the place's category.
  const kind = req ? (req.label ?? "Required") : (stop.role ?? CATEGORY[place.category] ?? "Stop");
  const facts: React.ReactNode[] = [];
  if (price && price !== "Free") facts.push(price);
  if (place.rating !== undefined)
    facts.push(
      <span className="stop-card__rate">
        {place.rating.toFixed(1)}
        <span className="stop-card__star" aria-hidden>
          ★
        </span>
        {place.userRatingCount !== undefined && <span className="stop-card__count"> ({shortCount(place.userRatingCount)})</span>}
      </span>,
    );
  // Opening hours get their own line (never squeezed into the price · rating line).
  // Why this stop, at a glance: ≤3 icon + short-label tags picked from the request (full reason in Details).
  const tags = reasonTags({ place, stop, context: tripContext, preferences, legSeconds: schedule?.legSeconds });
  const hours = hoursText(place) ?? (live && place.detailsLoaded ? "Hours unavailable" : undefined);

  return (
    <li
      ref={rowRef}
      className={`tp-row ${highlight ? "is-highlight" : ""}`}
      data-stop-id={stop.id}
    >
      <span className={`tl-icon tp-row__icon ${highlight ? "is-selected" : ""}`} aria-hidden>
        <CategoryIcon category={place.category} />
      </span>
      <div
        className={`stop-card ${selected ? "is-selected" : ""} ${changed ? "is-changed" : ""} ${hasPhoto ? "has-photo" : ""}`}
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`Stop ${index + 1}: ${place.name}${selected ? " (selected)" : ""}`}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("button,a")) return;
          selectStop(selected ? null : stop.id);
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            selectStop(selected ? null : stop.id);
          }
        }}
      >
        {/* Collapsed: name, one secondary line (what · when · how long), small square photo on the right. */}
        <div className="stop-card__main">
          <div className="stop-card__text">
            <h3 className="stop-card__name">{place.name}</h3>
            <p className="stop-card__when">
              <span className="stop-card__role">{kind}</span>
              {schedule && (
                <>
                  <span className="dot"> · </span>
                  <span className="stop-card__time">{formatClock(schedule.arriveMinutes)}</span>
                </>
              )}
              <span className="dot"> · </span>
              <span className="stop-card__time">{stop.plannedDurationMinutes} min</span>
            </p>
            {/* Why this place, for this request — always visible, right under the schedule line. */}
            {tags.length > 0 && (
              <ul className="stop-card__why" aria-label="Why this stop">
                {tags.map((t) => {
                  const Icon = REASON_ICON[t.icon];
                  return (
                    <li key={t.icon} className={`stop-card__tag ${t.unsure ? "is-unsure" : ""}`} title={t.title} aria-label={t.title}>
                      <Icon size={t.icon === "car" ? 19 : 15} />
                      <span>{t.label}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {req && (
              <p className={`stop-card__req ${req.scheduledMinutes === undefined ? "is-missing" : ""}`}>
                {req.locked && <IconLock size={13} />}
                {req.scheduledMinutes !== undefined ? `${req.purpose === "dropoff" ? "Drop-off" : "Pickup"} ${formatClock(req.scheduledMinutes)}` : `${req.purpose === "dropoff" ? "Drop-off" : "Pickup"} time needed`}
              </p>
            )}
          </div>
          {hasPhoto && (
            <button className="stop-card__thumb" aria-label={`Photos and details of ${place.name}`} onClick={() => openPlaceDetail(place.id, stop.id)}>
              <PhotoTile place={place} compact attribution={false} />
            </button>
          )}
        </div>
        {issue && issue.severity !== "info" && issue.code !== "required_missing_time" ? (
          <p className={`stop-card__warn ${issue.severity === "blocker" ? "is-blocker" : ""}`}>
            {issue.code === "closed_on_arrival" ? `May be closed when you arrive (${live ? "Google listed hours" : "demo hours"})` : shortIssue(issue)}
          </p>
        ) : selected && (issue?.code === "booking_recommended" || issue?.code === "booking_required") ? (
          <p className="stop-card__note">{shortIssue(issue)}</p>
        ) : null}

        {/* Expanded: the few facts that matter, then three actions. Address, drive maths and ordering live in Details. */}
        {selected && (
          <div className="stop-card__expand">
            {facts.length > 0 && (
              <p className="stop-card__facts">
                {/* Separators are drawn by CSS before each item; an item that wraps to a new line
                    starts the line without one. */}
                <span className="stop-card__facts-list">
                  {facts.map((f, i) => (
                    <span key={i} className="stop-card__fact">
                      {f}
                    </span>
                  ))}
                </span>
              </p>
            )}
            {hours && <p className="stop-card__hours">{hours}</p>}
            {stop.parking && (
              <p className="stop-card__parking">
                <IconParking size={14} />
                <span className="stop-card__parking-name">
                  {stop.parking.name}
                  {stop.parking.walkSeconds !== undefined && ` · ${Math.max(1, Math.round(stop.parking.walkSeconds / 60))} min walk${stop.parking.walkSource === "straight" ? " (est.)" : ""}`}
                </span>
                <button className="text-btn" onClick={() => removeParking(stop.id)}>
                  Remove
                </button>
              </p>
            )}
            <div className="stop-card__actions">
              <button className="chip-btn chip-btn--primary" onClick={() => openPlaceDetail(place.id, stop.id)}>
                Details
              </button>
              <button className={`chip-btn chip-btn--secondary ${parkingPlaceId === place.id ? "is-on" : ""}`} onClick={() => toggleParking(place.id, stop.id)} aria-pressed={parkingPlaceId === place.id}>
                <IconParking /> Parking
              </button>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}
