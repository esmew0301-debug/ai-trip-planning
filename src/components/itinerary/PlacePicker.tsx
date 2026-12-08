"use client";
import { useEffect, useMemo, useState } from "react";
import { getPlace } from "@/data/san-diego-places";
import { applyOperation, routeSignature } from "@/features/trip-editing/operations";
import { haversineMeters } from "@/lib/geometry";
import { formatDurationShort } from "@/lib/time";
import { requestAlternatives, searchLivePlaces } from "@/services/client";
import { searchPlaces } from "@/services/planning/demo-planner";
import type { PlaceCandidate } from "@/types/planning";
import { matchesInterest } from "@/services/planning/vocabulary";
import { useTripStore } from "@/store/trip-store";
import type { Interest } from "@/types/planning";
import { GlassButton } from "../glass/GlassButton";
import { GlassInput } from "../glass/GlassInput";
import { IconClose, IconSearch } from "../icons";

/** What a category chip searches for on Google (live mode). */
const FILTER_QUERY: Partial<Record<Interest, string>> = {
  beach: "beach",
  food: "restaurant",
  coffee: "coffee shop",
  scenic: "scenic viewpoint",
  shopping: "shopping center",
  park: "park",
  museum: "museum",
};

const FILTERS: { id: Interest | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "beach", label: "Beach" },
  { id: "food", label: "Food" },
  { id: "coffee", label: "Coffee" },
  { id: "scenic", label: "Views" },
  { id: "shopping", label: "Shopping" },
  { id: "park", label: "Parks" },
  { id: "museum", label: "Museums" },
];

/** Add / Replace sheet — choose a place and preview the detour on the map before committing. */
export function PlacePicker() {
  const picker = useTripStore((s) => s.picker);
  const draft = useTripStore((s) => s.draft);
  const trip = useTripStore((s) => s.trip);
  const routes = useTripStore((s) => s.routes);
  const previewId = useTripStore((s) => s.pickerPreviewPlaceId);
  const { closePicker, previewPlace, commitPicker, setPickerCandidates, openPicker, registerLivePlaces } = useTripStore.getState();
  const live = useTripStore((s) => s.placesLive);
  useTripStore((s) => s.placesRev);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Interest | "all">("all");
  const T = draft?.trip ?? trip;

  const replacing = picker?.kind === "replace" ? T.stops.find((s) => s.id === picker.stopId) : undefined;
  const pickerKey = picker ? (picker.kind === "replace" ? `replace:${picker.stopId}` : "add") : null;
  useEffect(() => {
    setQ("");
    setFilter("all");
  }, [pickerKey]);

  const inTrip = T.stops.map((s) => s.placeId);
  // Alternatives come from the active planner provider (via /api/planning), not from the UI.
  const [suggestions, setSuggestions] = useState<PlaceCandidate[]>([]);
  const replacingId = replacing?.id;
  useEffect(() => {
    setSuggestions([]);
    if (!replacingId) return;
    const ctrl = new AbortController();
    requestAlternatives(replacingId, T, ctrl.signal, useTripStore.getState().tripContext ?? undefined)
      .then(({ candidates, places }) => {
        if (places.length) registerLivePlaces(places);
        setSuggestions(candidates.slice(0, 6));
      })
      .catch(() => {});
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replacingId]);
  const offlineResults = useMemo(() => {
    if (live) return [];
    let list = searchPlaces(q, inTrip);
    if (filter !== "all") list = list.filter((p) => matchesInterest(p, filter));
    return list.slice(0, 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, q, filter, inTrip.join()]);

  // Live mode: Google Text Search (debounced, stale requests aborted), near the trip's stops.
  const [liveIds, setLiveIds] = useState<string[]>([]);
  const [liveState, setLiveState] = useState<{ phase: "idle" | "loading" | "done" | "error"; error?: string }>({ phase: "idle" });
  const liveQuery = q.trim() || (filter !== "all" ? (FILTER_QUERY[filter] ?? "") : "");
  useEffect(() => {
    if (!live) return;
    if (liveQuery.length < 2) {
      setLiveIds([]);
      setLiveState({ phase: "idle" });
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setLiveState({ phase: "loading" });
      const pts = T.stops.map((s) => getPlace(s.placeId).coordinate);
      const near = pts.length ? { lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lng: pts.reduce((a, p) => a + p.lng, 0) / pts.length } : undefined;
      const query = q.trim() && filter !== "all" ? `${q.trim()} ${FILTER_QUERY[filter] ?? ""}` : liveQuery;
      searchLivePlaces(/san diego/i.test(query) ? query : `${query}, San Diego`, { near, exclude: inTrip, max: 10, signal: ctrl.signal })
        .then((places) => {
          registerLivePlaces(places);
          setLiveIds(places.map((p) => p.id));
          setLiveState({ phase: "done" });
        })
        .catch((e: Error) => {
          if (ctrl.signal.aborted) return;
          setLiveIds([]);
          setLiveState({ phase: "error", error: e.message });
        });
    }, 450);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, liveQuery, q, filter]);
  // Replacing a meal / coffee / beach: places of the same kind come first in search results too.
  const replacingPlaceId = replacing?.placeId;
  const results = useMemo(() => {
    if (replacingPlaceId && !q) return [];
    const cat = replacingPlaceId ? getPlace(replacingPlaceId).category : undefined;
    const same = (id: string) => !!cat && getPlace(id).category === cat;
    const raw = live ? liveIds.map((id) => getPlace(id)) : offlineResults;
    return [...raw].sort((a, b) => Number(same(b.id)) - Number(same(a.id)));
  }, [replacingPlaceId, q, live, liveIds, offlineResults]);

  const candidateIds = useMemo(() => {
    const ids = [...suggestions.map((s) => s.placeId), ...results.map((p) => p.id)];
    return [...new Set(ids)].slice(0, 10);
  }, [suggestions, results]);
  useEffect(() => {
    setPickerCandidates(candidateIds);
  }, [candidateIds, setPickerCandidates]);

  if (!picker) return null;

  // Detour from actual routes (never straight-line): preview route total − current route total.
  const cur = routes[routeSignature(T)];
  let previewSig: string | null = null;
  if (previewId) {
    try {
      const pt =
        picker.kind === "add"
          ? applyOperation(T, { type: "ADD_STOP", placeId: previewId, position: picker.position })
          : applyOperation(T, { type: "REPLACE_STOP", stopId: picker.stopId, newPlaceId: previewId });
      previewSig = routeSignature(pt);
    } catch {
      previewSig = null;
    }
  }
  const prev = previewSig ? routes[previewSig] : undefined;
  let detour: string | null = null;
  if (cur?.status === "ready" && prev?.status === "ready") {
    const d = prev.result.legs.reduce((a, l) => a + l.durationSeconds, 0) - cur.result.legs.reduce((a, l) => a + l.durationSeconds, 0);
    detour = d >= 0 ? `+${formatDurationShort(d)} driving` : `−${formatDurationShort(-d)} driving`;
  }

  const posLabel =
    picker.kind === "add"
      ? picker.position === 0
        ? T.originId
          ? "after Home"
          : "at the start"
        : `after ${getPlace(T.stops[picker.position - 1].placeId).shortName ?? getPlace(T.stops[picker.position - 1].placeId).name}`
      : "";
  const previewPlaceObj = previewId ? getPlace(previewId) : null;

  // Reference point for the list's distances: the stop being replaced, or the stop before the
  // insert position (Home / first stop otherwise). These are straight-line distances — the list says
  // so once, above the rows; the selected row shows the real driving detour once the route is back.
  const refId =
    picker.kind === "replace"
      ? replacing?.placeId
      : picker.position > 0
        ? T.stops[picker.position - 1]?.placeId
        : (T.originId ?? T.stops[0]?.placeId);
  const refPlace = refId ? getPlace(refId) : null;
  // One short secondary detail: a meal's demo price, else the approximate (direct) distance.
  const distanceTo = (id: string) => {
    const p = getPlace(id);
    const price = /(\d+)\s*\$/.exec(p.priceNote ?? "")?.[1];
    if (price && (p.category === "restaurant" || p.category === "italian" || p.category === "coffee")) return `About $${price} / person`;
    if (!refPlace) return undefined;
    const mi = haversineMeters(refPlace.coordinate, p.coordinate) / 1609.344;
    return mi < 0.1 ? "Next door" : `≈${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi away`;
  };
  const subFor = (id: string) =>
    previewId === id ? (detour ?? (prev?.status === "error" ? "Driving time unavailable" : "Calculating driving time…")) : distanceTo(id);

  return (
    <section className="picker glass-detail" aria-label={picker.kind === "add" ? "Add a stop" : "Replace a stop"}>
      <header className="picker__head">
        <div>
          <h2>{picker.kind === "add" ? "Add a stop" : `Replace ${replacing?.role ?? "stop"}`}</h2>
          {replacing && <p className="picker__current">Now: {getPlace(replacing.placeId).name}</p>}
        </div>
        <button className="icon-btn" aria-label="Close" onClick={closePicker}>
          <IconClose />
        </button>
      </header>
      {picker.kind === "add" && (
        <div className="picker__pos" role="group" aria-label="Position in trip">
          <span>Position:</span>
          <button className="mini-btn" aria-label="Earlier" disabled={picker.position === 0} onClick={() => openPicker({ kind: "add", position: picker.position - 1 })}>
            ‹
          </button>
          <strong>
            Stop {picker.position + 1} · {posLabel}
          </strong>
          <button className="mini-btn" aria-label="Later" disabled={picker.position >= T.stops.length} onClick={() => openPicker({ kind: "add", position: picker.position + 1 })}>
            ›
          </button>
        </div>
      )}
      <GlassInput
        value={q}
        onChange={setQ}
        placeholder="Search places..."
        ariaLabel="Search places"
        icon={<IconSearch />}
        radius={12}
        autoFocus
      />
      {picker.kind === "add" && (
      <div className="picker__filters" role="tablist" aria-label="Category">
        {FILTERS.map((f) => (
          <button key={f.id} role="tab" aria-selected={filter === f.id} className={`filter-chip ${filter === f.id ? "is-on" : ""}`} onClick={() => setFilter(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
      )}
      <div className="picker__list" role="listbox" aria-label="Places">
        {suggestions.length > 0 && !q && filter === "all" && (
          <>
            <p className="picker__section">{replacing?.role ? `Other ${replacing.role.toLowerCase()} options` : "Suggested alternatives"}</p>
            {suggestions.map((c) => (
              <PlaceOption key={`s-${c.placeId}`} id={c.placeId} sub={subFor(c.placeId)} active={previewId === c.placeId} onPick={() => previewPlace(c.placeId)} />
            ))}
            {!replacing && <p className="picker__section">{live ? "Search results" : "All places"}</p>}
          </>
        )}
        {results.map((p) => (
          <PlaceOption key={p.id} id={p.id} sub={subFor(p.id)} active={previewId === p.id} onPick={() => previewPlace(p.id)} />
        ))}
        {live ? (
          <>
            {liveState.phase === "idle" && !suggestions.length && <p className="picker__empty">Type a place or pick a category to search Google Maps.</p>}
            {liveState.phase === "loading" && <p className="picker__empty">Searching Google Maps…</p>}
            {liveState.phase === "done" && !results.length && <p className="picker__empty">Google Maps found nothing in San Diego for “{liveQuery}”.</p>}
            {liveState.phase === "error" && (
              <p className="picker__empty picker__empty--error" role="alert">
                Search failed: {liveState.error}
              </p>
            )}
          </>
        ) : (
          !results.length && (q || !replacing) && <p className="picker__empty">No demo places match “{q}”.</p>
        )}
      </div>
      <footer className="picker__foot">
        {previewPlaceObj ? (
          <>
            <div className="picker__preview">
              <strong>{previewPlaceObj.name}</strong>
              <span className={detour?.startsWith("+") ? "is-cost" : "is-save"}>{detour ?? (prev?.status === "error" ? "Detour unavailable" : "Calculating detour…")}</span>
            </div>
            <GlassButton size="sm" onClick={() => commitPicker(previewPlaceObj.id)}>
              {picker.kind === "add" ? "Add Stop" : "Replace"}
            </GlassButton>
          </>
        ) : (
          <span className="picker__hint">Tap a place in the list or on the map.</span>
        )}
      </footer>
    </section>
  );
}

/** One result row: name, one secondary line (distance, or driving time when selected), chevron.
 * Ratings, photos, hours and descriptions stay in the destination details. */
function PlaceOption({ id, sub, active, onPick }: { id: string; sub?: string; active: boolean; onPick: () => void }) {
  const p = getPlace(id);
  return (
    <button role="option" aria-selected={active} className={`place-opt ${active ? "is-active" : ""}`} onClick={onPick}>
      <span className="place-opt__text">
        <strong>{p.name}</strong>
        {sub && <span>{sub}</span>}
      </span>
      <svg className="place-opt__chev" viewBox="0 0 24 24" aria-hidden>
        <path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
