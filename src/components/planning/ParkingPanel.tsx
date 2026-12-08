"use client";
import { findPlace } from "@/data/san-diego-places";
import { displayTrip, parkingFor, useTripStore } from "@/store/trip-store";
import type { ParkingOption } from "@/types/experience";
import { GlassButton } from "../glass/GlassButton";
import { IconClose, IconParking } from "../icons";

const walkMin = (o: ParkingOption) => (o.walkingDurationSeconds !== undefined ? Math.max(1, Math.round(o.walkingDurationSeconds / 60)) : undefined);
const meters = (m?: number) => (m === undefined ? "—" : m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`);
const spaces = (o: ParkingOption) => (o.availableSpaces === 0 ? "Full" : o.availableSpaces !== undefined && o.availabilityStatus !== "unknown" ? `${o.availableSpaces}` : "?");
const SOURCE = { live: "Live", reported: "Recently reported", demo: "Demo data", unknown: "Availability unknown" } as const;

/**
 * Parking mode: the selected lot (name, spaces, walk, distance), one muted secondary line, the other
 * options, and one action. The list and the map markers share one selected id (parkingOptionId); the
 * map centres the selected lot. Simulated space counts always say "Demo data".
 */
export function ParkingPanel() {
  const placeId = useTripStore((s) => s.parkingPlaceId);
  const optionId = useTripStore((s) => s.parkingOptionId);
  const stopId = useTripStore((s) => s.parkingStopId);
  const mode = useTripStore((s) => s.mode);
  useTripStore((s) => s.parkingAvailability);
  useTripStore((s) => s.parkingSpots);
  useTripStore((s) => s.placesRev);
  const st = useTripStore.getState();
  if (!placeId || mode === "SIMULATED_NAVIGATION") return null;
  const dest = findPlace(placeId);
  if (!dest) return null;
  const { options, recommendation, loading, error } = parkingFor(st, placeId);
  const o = options.find((x) => x.id === optionId) ?? options.find((x) => x.id === recommendation?.optionId) ?? options[0];
  const stop = displayTrip(st).stops.find((x) => x.id === stopId);
  const assigned = !!o && stop?.parking?.optionId === o.id;
  const star = !!o && o.id === recommendation?.optionId;
  const full = o?.availableSpaces === 0;
  const secondary = o
    ? [o.priceDescription, SOURCE[o.availabilityStatus], o.restrictions, o.source === "Google Maps" ? "Google Maps" : undefined].filter(Boolean).join(" · ")
    : "";

  return (
    <section className="place-detail glass-detail parking-panel" aria-label={`Parking near ${dest.name}`}>
      <header className="pk-head">
        <div className="pk-head__text">
          <h2 className="pk-name">
            {star && (
              <span className="pk-star" aria-label="Recommended">
                ★
              </span>
            )}
            <span className="pk-name__text">{o ? o.name : "Parking"}</span>
          </h2>
          <p className="pk-for">Parking for {dest.shortName ?? dest.name}</p>
        </div>
        <button className="icon-btn pd-close" aria-label="Back to route" onClick={() => st.toggleParking(null)}>
          <IconClose />
        </button>
      </header>

      {loading && <p className="pk-note">Searching Google Maps for parking…</p>}
      {error && <p className="pk-note">Parking search failed: {error}</p>}
      {!loading && !error && !options.length && <p className="pk-note">No public parking listed nearby.</p>}
      {!!options.length && !recommendation && <p className="pk-note">All nearby parking is full.</p>}

      {o && (
        <>
          <dl className={`pk-stats${full ? " is-full" : ""}`}>
            <div>
              <dt>Spaces</dt>
              <dd>{spaces(o)}</dd>
            </div>
            <div>
              <dt>Walk</dt>
              <dd>
                {walkMin(o) !== undefined ? `${walkMin(o)} min` : "—"}
                {o.walkingSource === "straight" && <span className="pk-est"> est.</span>}
              </dd>
            </div>
            <div>
              <dt>Distance</dt>
              <dd>{meters(o.walkingDistanceMeters)}</dd>
            </div>
          </dl>
          <p className="pk-secondary">{secondary}</p>
          {star && <p className="pk-reason">{recommendation!.reason.replace(/ · Demo data$/, "")}</p>}
        </>
      )}

      {options.length > 1 && (
        <ul className="pk-list" aria-label="Parking options">
          {options.map((x) => (
            <li key={x.id}>
              <button
                className={`pk-row${x.id === o?.id ? " is-on" : ""}${x.availableSpaces === 0 ? " is-full" : ""}`}
                onClick={() => st.focusParkingOption(x.id)}
                aria-pressed={x.id === o?.id}
                data-option-id={x.id}
              >
                <IconParking size={14} />
                <span className="pk-row__name">
                  <span className="pk-row__label">{x.name}</span>
                  {x.id === recommendation?.optionId && (
                    <span className="pk-star" aria-hidden>
                      ★
                    </span>
                  )}
                </span>
                <span className="pk-row__meta">
                  {x.availableSpaces === 0 ? "Full" : `${spaces(x)} spaces`} · {walkMin(x) !== undefined ? `${walkMin(x)} min` : "—"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {o && (
        <div className="pk-actions">
          {assigned ? (
            <>
              <button className="text-btn" onClick={() => stop && st.removeParking(stop.id)}>
                Remove
              </button>
              <GlassButton size="sm" onClick={() => st.toggleParking(null)}>
                Done
              </GlassButton>
            </>
          ) : (
            <GlassButton size="sm" onClick={() => st.assignParking(o)} disabled={full || !stop}>
              Navigate to Parking
            </GlassButton>
          )}
        </div>
      )}
    </section>
  );
}
