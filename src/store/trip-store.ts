"use client";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { emptyTrip, initialTrip } from "@/data/demo-scenarios";
import { findPlace, getPlace, isLivePlaceId, registerPlaces, setLivePhotos } from "@/data/san-diego-places";
import {
  OperationError,
  applyOperation,
  applyOperations,
  computeSchedule,
  legTarget,
  routePlaceIds,
  routeSignature,
  signatureOf,
} from "@/features/trip-editing/operations";
import { TripContextSchema, TripSchema } from "@/lib/validation/schemas";
import { BlockedError, fetchCatalogPhotos, fetchPlaceDetails, requestRevision, requestRoute, requestTrip, searchLivePlaces, type PlannerProviderInfo } from "@/services/client";
import type { GoogleBlocker } from "@/services/google/errors";
import type { Place } from "@/types/place";
import { suggestAlternatives as localAlternatives } from "@/services/planning/demo-planner";
import { walkText } from "@/data/parking";
import * as Group from "@/services/planning/intelligence/group";
import { validateTrip } from "@/services/planning/intelligence/feasibility";
import { emptyContext, forgetItem } from "@/services/planning/intelligence/preferences";
import type { GroupTrip, TripContext, Vote } from "@/types/constraints";
import type { TripOperation, TripPreferences } from "@/types/planning";
import type { RouteEntry, RouteResult, Trip } from "@/types/trip";
import type { ParkingOption } from "@/types/experience";
import { DemoAvailability, UnknownAvailability, optionsFromPlaces, parkingOptions, recommendParking } from "@/data/parking";
import { classifyIntent } from "@/services/planning/scenic-planner";
import { isFullPlanRequest } from "@/services/planning/intelligence/sequence";
import { bestInsertPosition, findNamedPlaces } from "@/services/planning/demo-planner";
import {
  addMessage,
  hasContent,
  newSessionId,
  sessionTitle,
  upsertSession,
  validSessions,
  type TripMessage,
  type TripSession,
} from "@/features/sessions/trip-sessions";

/**
 * Single source of truth for the demo.
 *
 * Guarantees (see docs/architecture.md):
 *  1. Stops have stable ids.                 5. undo() restores the previous committed trip.
 *  2. selectedStopId drives map AND cards.   6. Route failures never touch the itinerary.
 *  3. Routes are keyed by stop-order          7. Responses can only write to their own signature,
 *     signature, so order always matches.       so a stale response can't replace newer data.
 *  4. saveDraft commits, cancelDraft drops.  8. confirmRoute snapshots the latest committed trip.
 */

export type AppMode =
  | "HOME"
  | "PREFERENCE_INPUT"
  | "PLANNING"
  | "ITINERARY_REVIEW"
  | "ITINERARY_EDITING"
  | "AI_REVISION"
  | "ROUTE_CONFIRMATION"
  | "SIMULATED_NAVIGATION";

export type AssistantPhase = "idle" | "input" | "processing" | "proposal" | "unsupported" | "error";

export type Draft = {
  trip: Trip;
  origin: "manual" | "ai";
  /** For AI proposals: the instruction and the explanation shown for approval. */
  instruction?: string;
  summary?: string;
  details?: string[];
  changedStopIds: string[];
};

export type Picker = { kind: "add"; position: number } | { kind: "replace"; stopId: string };

export type NavState = {
  legIndex: number;
  meters: number;
  playing: boolean;
  arrived: boolean;
  /** Demo event: a stop flagged as closing early (stop id). */
  closureStopId?: string;
  closureHandled?: string[];
};

export type Toast = { id: number; text: string; undo?: boolean; tone?: "info" | "error" };

type State = {
  mode: AppMode;
  /** Mode to return to after leaving an overlay mode. */
  returnMode: "HOME" | "ITINERARY_REVIEW";
  trip: Trip;
  history: Trip[];
  draft: Draft | null;
  preferences: TripPreferences | null;
  planningSteps: string[];
  /**
   * Active-trip memory (group, budgets, required stops, accepted/rejected places). One copy, kept
   * next to the trip it belongs to; cleared with the trip, never carried into a new trip silently.
   */
  tripContext: TripContext | null;
  /**
   * The active trip session. Everything above that belongs to one trip (itinerary, undo, draft,
   * preferences, memory) plus `messages` is that session's own; New Trip starts an empty one and
   * History (`sessions`) keeps the others untouched.
   */
  sessionId: string;
  sessionCreatedAt: string;
  sessionUpdatedAt: string;
  /** Requests and planner replies of the active trip only (never sent along with another trip). */
  messages: TripMessage[];
  /** History: saved trips. The active trip is written into it on New Trip, on switching and on save. */
  sessions: TripSession[];
  /** A trip opened from History whose places are being reloaded. */
  sessionLoading: string | null;
  /** Collaborative planning (local simulation on one device). Not persisted. */
  group: GroupTrip | null;
  provider: PlannerProviderInfo | null;

  selectedStopId: string | null;
  detail: { placeId: string; stopId?: string; expanded: boolean } | null;
  picker: Picker | null;
  pickerPreviewPlaceId: string | null;
  /** Candidate places currently listed in the picker (drawn as orange pins). */
  pickerCandidates: string[];
  /** The picker was opened from review (not Edit Trip): picking applies at once, with Undo. */
  pickerAuto: boolean;
  /** Parking mode: the destination whose parking is shown (null = route overview). */
  parkingPlaceId: string | null;
  /** The stop parking is being chosen for (parking is assigned to a stop). */
  parkingStopId: string | null;
  /** Parking option focused on the map / in the parking panel. */
  parkingOptionId: string | null;
  /** Availability source for offline parking: simulated counts ("demo") or none ("unknown"). */
  parkingAvailability: "demo" | "unknown";
  /** Scenic highlight focused on the map. */
  highlightId: string | null;
  /** Map presentation chosen by the user. Navigation always uses the 3D follow camera. */
  mapView: "2d" | "3d";
  /** Bumped to ask the map to recenter the navigation camera after manual rotate/tilt. */
  recenterRequest: number;
  /** The user moved the camera while driving; the follow camera waits for "Re-center". */
  navFollowPaused: boolean;
  /** Bumped to ask the map to refit the whole trip. */
  fitRequest: number;

  assistant: { phase: AssistantPhase; intent: "plan" | "revise"; input: string; message?: string; suggestions?: string[]; question?: boolean };

  routes: Record<string, RouteEntry>;
  lastReadySignature: string | null;
  simulateRouteFailure: boolean;

  confirmed: { trip: Trip; route: RouteResult } | null;
  nav: NavState | null;
  confirmError: string | null;

  toast: Toast | null;
  hydrated: boolean;

  /** Bumped whenever live (Google) places are registered, so views re-read them. */
  placesRev: number;
  /** Place Details failures by place id (the exact Google blocker). */
  placeErrors: Record<string, GoogleBlocker>;
  /** Real parking found near a live place (Google Places, type "parking"), by place id. */
  parkingSpots: Record<string, string[] | "loading" | { error: string }>;
  /** Last blocker seen on any Google call (shown in the config notice). */
  lastBlocker: GoogleBlocker | null;
  /** The server's Places + Routes key works (checked against Google by /api/google/status). */
  placesLive: boolean;
  /** The server talks to the test mock, not Google (labelled everywhere). */
  googleMock: boolean;
  /** Maps JavaScript API failure in this browser (exact Google error), if any. */
  mapsJsBlocker: GoogleBlocker | null;
  /** Which map engine is drawing: "google" (live) or "maplibre" (offline preview). */
  mapEngine: "google" | "maplibre" | null;
};

type Actions = {
  // shell
  setMode: (m: AppMode) => void;
  openPanel: () => void;
  closePanel: () => void;
  showToast: (text: string, opts?: { undo?: boolean; tone?: Toast["tone"] }) => void;
  dismissToast: () => void;
  // selection / details
  selectStop: (stopId: string | null, opts?: { openDetail?: boolean }) => void;
  openPlaceDetail: (placeId: string, stopId?: string) => void;
  setDetailExpanded: (v: boolean) => void;
  closeDetail: () => void;
  toggleParking: (placeId: string | null, stopId?: string) => void;
  focusParkingOption: (optionId: string | null) => void;
  /** Use this parking for the stop: the drive ends at the lot, then a walk to the place. Undoable. */
  assignParking: (option: ParkingOption) => void;
  removeParking: (stopId: string) => void;
  setParkingAvailability: (v: "demo" | "unknown") => void;
  focusHighlight: (id: string | null) => void;
  addHighlightStop: (highlightId: string) => void;
  setMapView: (v: "2d" | "3d") => void;
  requestRecenter: () => void;
  // assistant
  openAssistant: (intent?: "plan" | "revise") => void;
  closeAssistant: () => void;
  setAssistantInput: (v: string) => void;
  setAssistantIntent: (i: "plan" | "revise") => void;
  submitAssistant: (opts?: { inline?: boolean }) => Promise<void>;
  /** Reply to the open question (e.g. "2 PM" for the pickup time) from the trip panel. */
  answerQuestion: (text: string) => Promise<void>;
  /** Parking intent: open parking for the stop named in the text (or the selected / next stop). */
  openParkingFromText: (text: string) => boolean;
  // editing
  startEditing: () => void;
  applyDraftOp: (op: TripOperation) => boolean;
  saveDraft: (message?: string) => void;
  cancelDraft: () => void;
  undo: () => void;
  /** Lock / unlock a required stop. Applies to the draft when editing, otherwise to the trip (undoable). */
  setStopLock: (stopId: string, locked: boolean) => void;
  /** The user's own queue estimate for a stop (minutes). */
  setStopQueue: (stopId: string, minutes: number) => void;
  // trip memory
  forgetMemory: (key: string) => void;
  clearTripMemory: () => void;
  // group planning
  openGroup: () => void;
  closeGroup: () => void;
  groupAddTraveler: (name: string) => void;
  groupRemoveTraveler: (id: string) => void;
  groupSetBudget: (id: string, amount: number | undefined) => void;
  groupSuggest: (travelerId: string, placeId: string) => void;
  groupVote: (travelerId: string, placeId: string, vote: Vote) => void;
  groupSetThreshold: (n: number) => void;
  buildGroupTrip: () => Promise<void>;
  openPicker: (p: Picker) => void;
  closePicker: () => void;
  previewPlace: (placeId: string | null) => void;
  setPickerCandidates: (ids: string[]) => void;
  requestFit: () => void;
  commitPicker: (placeId: string) => void;
  // routing
  ensureRoute: (placeIds: string[]) => void;
  retryRoute: (signature: string) => void;
  setSimulateRouteFailure: (v: boolean) => void;
  // confirmation & navigation
  requestConfirmation: () => void;
  /** Primary action: start right away when the route is ready and nothing needs a look; otherwise confirm first. */
  startRoute: () => void;
  confirmRoute: () => void;
  startNavigation: () => void;
  setNav: (patch: Partial<NavState>) => void;
  advanceStop: () => void;
  continueFromStop: () => void;
  simulateClosure: () => void;
  acceptClosureAlternative: (newPlaceId: string) => void;
  dismissClosure: () => void;
  endNavigation: () => void;
  // persistence
  resetDemo: () => void;
  /** Save the current trip to History and start a fresh, independent one on the empty map. */
  newTrip: () => void;
  /** Reopen a trip from History (the current one is saved first). Never merges the two. */
  openSession: (id: string) => void;
  /** Demo menu: load the itinerary shown in the original design screenshots. */
  loadDesignExample: () => void;
  // live places
  registerLivePlaces: (places: Place[]) => void;
  ensurePlaceDetails: (placeIds: string[]) => void;
  noteBlocker: (b: GoogleBlocker) => void;
};

export type TripStore = State & Actions;

const controllers = new Map<string, AbortController>();
/** Catalogue places whose Google photo match was requested (live mode). */
const photoMatches = new Set<string>();
let toastSeq = 0;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let assistantAbort: AbortController | undefined;
/** Bumped whenever a trip is opened from History: a slower earlier open never lands. */
let openSeq = 0;

const nowIso = () => new Date().toISOString();

/** A clean, independent trip session: nothing from any other trip. */
const cleanSession = (): Partial<State> => {
  const at = nowIso();
  return {
    sessionId: newSessionId(),
    sessionCreatedAt: at,
    sessionUpdatedAt: at,
    messages: [],
    trip: emptyTrip(),
    history: [],
    draft: null,
    preferences: null,
    planningSteps: [],
    tripContext: null,
    group: null,
    selectedStopId: null,
    detail: null,
    picker: null,
    pickerPreviewPlaceId: null,
    pickerCandidates: [],
    pickerAuto: false,
    parkingPlaceId: null,
    parkingStopId: null,
    parkingOptionId: null,
    highlightId: null,
    confirmed: null,
    confirmError: null,
    mode: "HOME",
    returnMode: "HOME",
    assistant: { phase: "idle", intent: "plan", input: "" },
  };
};

/** The active trip as a History entry (null while it has nothing to keep). */
export function snapshotSession(s: State): TripSession | null {
  const draft = s.draft?.origin === "manual" ? s.draft.trip : null;
  if (!hasContent(s.trip, draft)) return null;
  return {
    id: s.sessionId,
    createdAt: s.sessionCreatedAt,
    updatedAt: s.sessionUpdatedAt,
    title: sessionTitle(draft ?? s.trip),
    destination: "San Diego",
    status: s.trip.stops.length ? "planned" : "draft",
    trip: { ...s.trip, status: s.trip.status === "navigating" ? "confirmed" : s.trip.status },
    draft,
    preferences: s.preferences,
    context: s.tripContext,
    planningSteps: s.planningSteps,
    messages: s.messages,
  };
}

/** History including the active trip's latest state. */
export function sessionsWithActive(s: State): TripSession[] {
  const snap = snapshotSession(s);
  return snap ? upsertSession(s.sessions, snap) : s.sessions;
}

/** localStorage that never throws into the app: a failed write is reported once, History stays in memory. */
let storageFailed = false;
const storageHooks: { onFailure?: () => void } = {};
const safeLocalStorage = {
  getItem: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
      storageFailed = false;
    } catch {
      if (!storageFailed) {
        storageFailed = true;
        storageHooks.onFailure?.();
      }
    }
  },
  removeItem: (k: string) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

const freshState = (): Omit<State, "hydrated"> => ({
  mode: "HOME",
  returnMode: "HOME",
  trip: emptyTrip(),
  history: [],
  draft: null,
  preferences: null,
  planningSteps: [],
  tripContext: null,
  sessionId: newSessionId(),
  sessionCreatedAt: nowIso(),
  sessionUpdatedAt: nowIso(),
  messages: [],
  sessions: [],
  sessionLoading: null,
  group: null,
  provider: null,
  selectedStopId: null,
  detail: null,
  picker: null,
  pickerPreviewPlaceId: null,
  pickerCandidates: [],
  pickerAuto: false,
  parkingPlaceId: null,
  parkingStopId: null,
  parkingOptionId: null,
  parkingAvailability: "demo",
  highlightId: null,
  mapView: "2d",
  recenterRequest: 0,
  navFollowPaused: false,
  fitRequest: 0,
  assistant: { phase: "idle", intent: "plan", input: "" },
  routes: {},
  lastReadySignature: null,
  simulateRouteFailure: false,
  confirmed: null,
  nav: null,
  confirmError: null,
  toast: null,
  placesRev: 0,
  placeErrors: {},
  parkingSpots: {},
  lastBlocker: null,
  placesLive: false,
  googleMock: false,
  mapsJsBlocker: null,
  mapEngine: null,
});

export const DESIGN_EXAMPLE_PROMPT = "La Jolla Cove, Bencotto Italian Kitchen in Little Italy, Sunset Cliffs Natural Park for the sunset, and Seaport Village";

const detailRequests = new Map<string, Promise<void>>();

/** The itinerary currently on screen (draft wins over committed trip). */
export function displayTrip(s: Pick<State, "draft" | "trip">): Trip {
  return s.draft?.trip ?? s.trip;
}

export function routeFor(s: Pick<State, "routes">, trip: Trip): RouteResult | undefined {
  const e = s.routes[routeSignature(trip)];
  return e?.status === "ready" ? e.result : undefined;
}

/** Parking options for a destination (catalogue: OSM + pedestrian routes; live: Google results) and the recommendation. */
export function parkingFor(s: Pick<State, "parkingSpots" | "parkingAvailability">, placeId: string): { options: ParkingOption[]; recommendation: ReturnType<typeof recommendParking>; loading: boolean; error?: string } {
  if (isLivePlaceId(placeId)) {
    const spots = s.parkingSpots[placeId];
    const place = findPlace(placeId);
    if (!place || !Array.isArray(spots)) return { options: [], recommendation: null, loading: spots === "loading", error: spots && typeof spots === "object" && "error" in spots ? spots.error : undefined };
    const options = optionsFromPlaces(place, spots.map((id) => findPlace(id)).filter((p): p is Place => !!p));
    return { options, recommendation: recommendParking(options), loading: false };
  }
  const options = parkingOptions(placeId, s.parkingAvailability === "demo" ? DemoAvailability : UnknownAvailability);
  return { options, recommendation: recommendParking(options), loading: false };
}

/** Reversible edits apply immediately (with Undo); removals, unlocks and big reorders ask first. */
function isDirectApply(trip: Trip, ops: TripOperation[]): boolean {
  const waypoint = (stopId: string) => findPlace(trip.stops.find((s) => s.id === stopId)?.placeId ?? "")?.category === "waypoint";
  if (ops.some((o) => o.type === "SET_LOCK")) return false;
  if (ops.some((o) => o.type === "REMOVE_STOP" && !waypoint(o.stopId))) return false;
  const moves = ops.filter((o) => o.type === "MOVE_STOP").length;
  return moves <= 1 || trip.mode === "scenic";
}

/** Stop id the car is about to drive to if it will be closed on arrival (demo hours), else undefined. */
function closedTarget(confirmed: { trip: Trip; route: RouteResult }, legIndex: number, handled: string[]): string | undefined {
  const target = legTarget(confirmed.trip, legIndex);
  const stop = confirmed.trip.stops[target];
  if (!stop || handled.includes(stop.id)) return undefined;
  const sched = computeSchedule(confirmed.trip, confirmed.route);
  return sched?.entries[target]?.closedOnArrival ? stop.id : undefined;
}

export const useTripStore = create<TripStore>()(
  persist(
    (set, get) => ({
      ...freshState(),
      hydrated: false,

      // ———————————————————————————————————————— shell
      setMode: (mode) => set({ mode }),
      openPanel: () => set((s) => ({ mode: s.mode === "HOME" ? "ITINERARY_REVIEW" : s.mode, returnMode: "ITINERARY_REVIEW" })),
      closePanel: () => {
        const s = get();
        if (s.draft) return; // must Save or Cancel first
        set({ mode: "HOME", returnMode: "HOME", picker: null, pickerPreviewPlaceId: null });
      },
      showToast: (text, opts) => {
        clearTimeout(toastTimer);
        const id = ++toastSeq;
        set({ toast: { id, text, undo: opts?.undo, tone: opts?.tone ?? "info" } });
        toastTimer = setTimeout(() => {
          if (get().toast?.id === id) set({ toast: null });
        }, opts?.undo ? 7000 : 4000);
      },
      dismissToast: () => set({ toast: null }),

      // ———————————————————————————————————————— selection
      selectStop: (stopId, opts) => {
        if (!stopId) return set({ selectedStopId: null });
        const t = displayTrip(get());
        const stop = t.stops.find((s) => s.id === stopId);
        if (!stop) return;
        set({ selectedStopId: stopId, parkingPlaceId: null, parkingStopId: null, parkingOptionId: null, highlightId: null });
        if (opts?.openDetail) {
          set({ detail: { placeId: stop.placeId, stopId, expanded: false } });
          get().ensurePlaceDetails([stop.placeId]);
        }
      },
      openPlaceDetail: (placeId, stopId) => {
        // "Details" opens the full panel in one tap (photo, hours, address, price, practical facts).
        set({ detail: { placeId, stopId, expanded: true }, selectedStopId: stopId ?? get().selectedStopId });
        get().ensurePlaceDetails([placeId]);
      },
      setDetailExpanded: (expanded) => set((s) => (s.detail ? { detail: { ...s.detail, expanded } } : {})),
      closeDetail: () => set({ detail: null }),
      toggleParking: (placeId, stopId) => {
        const s = get();
        // Leaving parking mode restores the route overview; an assigned parking stays on the stop.
        if (!placeId || s.parkingPlaceId === placeId) return set({ parkingPlaceId: null, parkingStopId: null, parkingOptionId: null });
        const stop = stopId ?? displayTrip(s).stops.find((x) => x.placeId === placeId)?.id ?? null;
        const assigned = displayTrip(s).stops.find((x) => x.id === stop)?.parking?.optionId;
        const rec = parkingFor(s, placeId).recommendation?.optionId ?? null;
        set({ parkingPlaceId: placeId, parkingStopId: stop, parkingOptionId: assigned ?? rec, detail: null, highlightId: null, selectedStopId: stop ?? s.selectedStopId });
        // Live places: real parking from Google Places (type "parking") near the stop. Never invented.
        const place = findPlace(placeId);
        if (!place || !isLivePlaceId(placeId) || Array.isArray(s.parkingSpots[placeId]) || s.parkingSpots[placeId] === "loading") return;
        set((st) => ({ parkingSpots: { ...st.parkingSpots, [placeId]: "loading" } }));
        searchLivePlaces("parking", { near: place.coordinate, includedType: "parking", max: 6 })
          .then((spots) => {
            const near = spots.filter((p) => Math.hypot(p.coordinate.lng - place.coordinate.lng, p.coordinate.lat - place.coordinate.lat) < 0.02);
            get().registerLivePlaces(near);
            set((st) => ({ parkingSpots: { ...st.parkingSpots, [placeId]: near.map((p) => p.id) } }));
          })
          .catch((e: Error) => {
            if (e instanceof BlockedError) get().noteBlocker(e.blocker);
            set((st) => ({ parkingSpots: { ...st.parkingSpots, [placeId]: { error: e.message } } }));
          });
      },

      focusParkingOption: (optionId) => set({ parkingOptionId: optionId }),
      assignParking: (o) => {
        const s = get();
        const stopId = s.parkingStopId ?? displayTrip(s).stops.find((x) => x.placeId === o.destinationPlaceId)?.id;
        if (!stopId) return get().showToast("Add this place to the trip first.", { tone: "error" });
        const op: TripOperation = {
          type: "SET_PARKING",
          stopId,
          parking: { optionId: o.id, placeId: o.placeId, name: o.name, walkMeters: o.walkingDistanceMeters, walkSeconds: o.walkingDurationSeconds, walkSource: o.walkingSource },
        };
        const dest = findPlace(o.destinationPlaceId);
        const walk = walkText(o);
        if (s.draft) get().applyDraftOp(op);
        else {
          try {
            set({ history: [...s.history, s.trip].slice(-20), trip: applyOperation(s.trip, op), confirmed: null });
          } catch (e) {
            return get().showToast((e as Error).message, { tone: "error" });
          }
        }
        set({ parkingPlaceId: null, parkingStopId: null, parkingOptionId: null, selectedStopId: stopId });
        get().showToast(`Parking set: ${o.name}${walk ? ` · ${walk.split(" · ")[1]} to ${dest?.shortName ?? dest?.name ?? "the stop"}` : ""}. Route updated.`, { undo: !s.draft });
      },
      removeParking: (stopId) => {
        const s = get();
        const op: TripOperation = { type: "SET_PARKING", stopId, parking: null };
        if (s.draft) return void get().applyDraftOp(op);
        try {
          set({ history: [...s.history, s.trip].slice(-20), trip: applyOperation(s.trip, op), confirmed: null });
          get().showToast("Parking removed. Route updated.", { undo: true });
        } catch (e) {
          get().showToast((e as Error).message, { tone: "error" });
        }
      },
      setParkingAvailability: (v) => {
        const s = get();
        set({ parkingAvailability: v, parkingOptionId: s.parkingPlaceId ? (parkingFor({ ...s, parkingAvailability: v }, s.parkingPlaceId).recommendation?.optionId ?? null) : null });
      },
      focusHighlight: (id) => set({ highlightId: id, parkingPlaceId: null, parkingStopId: null, parkingOptionId: null, detail: null }),
      addHighlightStop: (hid) => {
        const s = get();
        const t = displayTrip(s);
        const h = t.scenic?.highlights.find((x) => x.id === hid);
        if (!h?.placeId || !findPlace(h.placeId)) return;
        if (t.stops.some((x) => x.placeId === h.placeId)) return get().showToast(`${h.name} is already a stop.`);
        // Insert next to the nearest point of the drive.
        let pos = t.stops.length;
        let best = Infinity;
        t.stops.forEach((st, i) => {
          const c = getPlace(st.placeId).coordinate;
          const d = Math.hypot(c.lng - h.coordinate.lng, c.lat - h.coordinate.lat);
          if (d < best) {
            best = d;
            pos = i + 1;
          }
        });
        const op: TripOperation = { type: "ADD_STOP", placeId: h.placeId, position: pos, reason: "Scenic highlight you added.", minutes: 30 };
        if (s.draft) get().applyDraftOp(op);
        else {
          try {
            set({ history: [...s.history, s.trip].slice(-20), trip: applyOperation(s.trip, op), confirmed: null });
          } catch (e) {
            return get().showToast((e as Error).message, { tone: "error" });
          }
        }
        set({ highlightId: null });
        get().showToast(`Added ${h.name} as a stop (30 min). Route updated.`, { undo: !s.draft });
      },
      setMapView: (v) => set({ mapView: v }),
      requestRecenter: () => set((s) => ({ recenterRequest: s.recenterRequest + 1 })),

      // ———————————————————————————————————————— assistant
      openAssistant: (intent) => {
        const s = get();
        if (s.mode === "SIMULATED_NAVIGATION") return; // no long typing while driving
        const i = intent ?? (s.trip.stops.length ? "revise" : "plan");
        set({
          assistant: { ...s.assistant, phase: "input", intent: i, message: undefined, suggestions: undefined },
          mode: i === "plan" ? "PREFERENCE_INPUT" : "AI_REVISION",
          returnMode: s.mode === "ITINERARY_REVIEW" || s.mode === "ITINERARY_EDITING" ? "ITINERARY_REVIEW" : s.mode === "HOME" ? "HOME" : s.returnMode,
          detail: null,
        });
      },
      closeAssistant: () => {
        assistantAbort?.abort();
        const s = get();
        // Closing the assistant while an AI proposal is pending discards the proposal (never auto-applies).
        const draft = s.draft?.origin === "ai" ? null : s.draft;
        set({
          assistant: { ...s.assistant, phase: "idle", message: undefined, suggestions: undefined },
          draft,
          mode: draft ? "ITINERARY_EDITING" : s.returnMode,
        });
      },
      setAssistantInput: (input) => set((s) => ({ assistant: { ...s.assistant, input } })),
      setAssistantIntent: (intent) =>
        set((s) => ({ assistant: { ...s.assistant, intent, phase: "input", message: undefined, suggestions: undefined }, mode: intent === "plan" ? "PREFERENCE_INPUT" : "AI_REVISION" })),
      answerQuestion: async (text) => {
        if (!text.trim()) return;
        set((s) => ({ assistant: { ...s.assistant, input: text.trim() } }));
        await get().submitAssistant({ inline: true });
      },
      submitAssistant: async (opts): Promise<void> => {
        const s = get();
        const text = s.assistant.input.trim();
        if (!text || s.assistant.phase === "processing") return;
        assistantAbort?.abort();
        const ctrl = new AbortController();
        assistantAbort = ctrl;
        // Every request belongs to the trip it was made in: a reply that arrives after New Trip or
        // after another trip was opened is dropped, never applied to the trip now on screen.
        const sid = s.sessionId;
        const stale = () => ctrl.signal.aborted || get().sessionId !== sid;
        const said = (reply: string | undefined) => (st: State) => ({ messages: addMessage(addMessage(st.messages, "user", text), "assistant", reply ?? "") });
        const current = displayTrip(s);
        const hasTrip = current.stops.length > 0;
        const kind = classifyIntent(text);

        // —— parking: open parking for the named (or selected / next) stop. No server round trip needed.
        if (kind === "parking" && hasTrip && get().openParkingFromText(text)) return;

        // The user never picks "plan" vs "change": an existing trip is revised unless the request is a
        // different kind of trip (a scenic drive from a normal trip) — the server can also say "new trip".
        // A complete itinerary described again ("start from home, airport, coffee, lunch…") is always a new plan.
        let intent: "plan" | "revise" = hasTrip && !(kind === "scenic" && current.mode !== "scenic") && !isFullPlanRequest(text) ? "revise" : "plan";
        const inline = !!opts?.inline && intent === "revise";
        set({ assistant: { ...s.assistant, phase: "processing", intent, message: undefined, suggestions: undefined, question: false }, mode: inline ? s.mode : intent === "plan" ? "PLANNING" : "AI_REVISION", planningSteps: [] });
        const started = performance.now();
        // A short minimum keeps the processing state legible; no fake token streaming.
        const settle = async () => {
          const wait = 650 - (performance.now() - started);
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        };
        let revisionFailure: { message: string; suggestions: string[] } | null = null;
        const fail = (message: string, phase: AssistantPhase = "unsupported", suggestions: string[] = []): void => {
          set((st) => ({ ...said(message)(st), assistant: { ...st.assistant, phase, message, suggestions }, mode: intent === "plan" ? "PREFERENCE_INPUT" : "AI_REVISION" }));
        };
        try {
          if (intent === "revise") {
            const base = displayTrip(get());
            const r = await requestRevision(text, base, ctrl.signal, get().tripContext ?? undefined);
            await settle();
            if (stale()) return;
            if (r.kind === "new-trip" || r.kind === "scenic") intent = "plan";
            else if (r.kind === "unsupported") {
              // Not an edit of this trip — maybe a whole new plan ("a coastal afternoon with Italian food").
              // Try planning; the current trip stays one Undo away. If that fails too, explain the edit failure.
              revisionFailure = r;
              intent = "plan";
            }
            else if (r.kind === "answer") {
              set((st) => ({ ...said([r.message, ...r.details].join(" "))(st), assistant: { ...st.assistant, phase: "input", input: "", message: [r.message, ...r.details].join(" "), question: true }, mode: "AI_REVISION" }));
              return;
            } else if (r.kind === "context") {
              // Memory-only update: nothing in the itinerary changes.
              set((st) => ({ ...said(r.summary)(st), tripContext: r.context, assistant: { ...st.assistant, phase: "input", input: "", message: r.summary }, mode: "AI_REVISION" }));
              return;
            } else {
              if (r.places?.length) get().registerLivePlaces(r.places);
              let next: Trip;
              try {
                next = applyOperations(base, r.operations);
              } catch (e) {
                return fail((e as Error).message);
              }
              const before = new Map(base.stops.map((st, i) => [st.id, i]));
              const changed = next.stops.filter((st, i) => before.get(st.id) !== i).map((st) => st.id);
              if (r.context) set({ tripContext: r.context });
              if (!get().draft && isDirectApply(base, r.operations)) {
                // Unambiguous and reversible: apply now, confirm briefly, offer Undo.
                const cur = get();
                set({
                  ...said(r.summary)(cur),
                  history: [...cur.history, cur.trip].slice(-20),
                  trip: { ...next, status: "draft" },
                  confirmed: null,
                  selectedStopId: changed[0] ?? cur.selectedStopId,
                  assistant: { ...cur.assistant, phase: "idle", input: "" },
                  mode: "ITINERARY_REVIEW",
                  returnMode: "ITINERARY_REVIEW",
                });
                get().showToast(r.summary, { undo: true });
                return;
              }
              set((st) => ({
                ...said(r.summary)(st),
                draft: { trip: next, origin: "ai", instruction: text, summary: r.summary, details: r.details, changedStopIds: changed },
                selectedStopId: changed[0] ?? st.selectedStopId,
                assistant: { ...st.assistant, phase: "proposal" },
                mode: "AI_REVISION",
              }));
              return;
            }
            set((st) => ({ assistant: { ...st.assistant, intent: "plan" }, mode: "PLANNING" }));
          }

          // A new plan while a trip is open is a NEW trip: it gets no memory from the open one (that
          // trip is saved to History as it is). Planning into this trip's empty map keeps its own memory.
          const r = await requestTrip(text, ctrl.signal, { context: hasTrip ? undefined : (get().tripContext ?? undefined) });
          await settle();
          if (stale()) return;
          if (!r.ok) {
            if (r.blocker) get().noteBlocker(r.blocker);
            if (revisionFailure && !r.blocker) {
              intent = "revise";
              return fail(revisionFailure.message, "unsupported", revisionFailure.suggestions);
            }
            return fail(r.error, r.blocker ? "error" : "unsupported", r.suggestions);
          }
          if (r.proposal.places?.length) get().registerLivePlaces(r.proposal.places);
          const cur = get();
          const p = r.proposal;
          const replaced = hasContent(cur.trip, cur.draft?.trip ?? null);
          const ready = p.trip.mode === "scenic" ? `Your ${p.trip.title.toLowerCase()} is ready.` : "Your trip is ready.";
          set({
            // Replacing an open trip: that trip goes to History unchanged; this one is a new session.
            ...(replaced ? { sessions: sessionsWithActive(cur), ...cleanSession() } : {}),
            messages: addMessage(addMessage(replaced ? [] : cur.messages, "user", text), "assistant", ready),
            history: [],
            trip: p.trip,
            draft: null,
            preferences: p.preferences,
            planningSteps: p.steps,
            tripContext: p.context ?? null,
            provider: r.provider,
            selectedStopId: null,
            detail: null,
            parkingPlaceId: null,
            parkingStopId: null,
            parkingOptionId: null,
            highlightId: null,
            assistant: { ...cur.assistant, phase: "idle", input: "" },
            mode: "ITINERARY_REVIEW",
            returnMode: "ITINERARY_REVIEW",
            confirmed: null,
          });
          const open = p.context?.openQuestions[0];
          // An open question is asked in the trip panel, with its own reply field — not in a toast.
          void open;
          get().showToast(replaced ? `${ready} Your previous trip is in History.` : ready);
          get().ensurePlaceDetails(p.trip.stops.map((x) => x.placeId));
          // "Where can I park at Balboa Park?" with no trip: plan the place, then show its parking.
          if (kind === "parking" && p.trip.stops[0]) get().toggleParking(p.trip.stops[0].placeId, p.trip.stops[0].id);
        } catch (e) {
          if (stale()) return;
          if (e instanceof BlockedError) get().noteBlocker(e.blocker);
          fail(`Something went wrong: ${(e as Error).message}. Your trip hasn't changed.`, "error");
        }
      },
      openParkingFromText: (text) => {
        const s = get();
        const t = displayTrip(s);
        const tripPlaces = t.stops.map((x) => getPlace(x.placeId));
        const named = findNamedPlaces(text, tripPlaces)[0];
        let stop = named ? t.stops.find((x) => x.placeId === named.id) : undefined;
        if (!stop) {
          const other = findNamedPlaces(text)[0];
          if (other) {
            // A place that isn't in the trip yet: add it (undoable), then show its parking.
            const op: TripOperation = { type: "ADD_STOP", placeId: other.id, position: bestInsertPosition(t, other.id) };
            try {
              const next = applyOperation(t, op);
              set({ history: [...s.history, s.trip].slice(-20), trip: next, draft: null, confirmed: null });
              stop = next.stops.find((x) => x.placeId === other.id);
              get().showToast(`Added ${getPlace(other.id).name}.`, { undo: true });
            } catch {
              return false;
            }
          }
        }
        stop ??= t.stops.find((x) => x.id === s.selectedStopId) ?? t.stops.find((x) => !["waypoint", "airport"].includes(getPlace(x.placeId).category));
        if (!stop) return false;
        set((st) => ({ assistant: { ...st.assistant, phase: "idle", input: "" }, mode: st.returnMode === "HOME" ? "ITINERARY_REVIEW" : st.returnMode }));
        get().toggleParking(stop.placeId, stop.id);
        return true;
      },

      // ———————————————————————————————————————— editing
      startEditing: () => {
        const s = get();
        if (s.draft) return set({ mode: "ITINERARY_EDITING" });
        set({ draft: { trip: { ...s.trip, stops: [...s.trip.stops] }, origin: "manual", changedStopIds: [] }, mode: "ITINERARY_EDITING", returnMode: "ITINERARY_REVIEW", detail: null });
      },
      applyDraftOp: (op) => {
        const s = get();
        const base = s.draft?.trip ?? s.trip;
        try {
          const next = applyOperation(base, op);
          const changed = new Set(s.draft?.changedStopIds ?? []);
          if (op.type === "MOVE_STOP" || op.type === "ADJUST_DURATION") changed.add(op.stopId);
          if (op.type === "ADD_STOP" || op.type === "REPLACE_STOP") {
            const pid = op.type === "ADD_STOP" ? op.placeId : op.newPlaceId;
            const st = next.stops.find((x) => x.placeId === pid);
            if (st) changed.add(st.id);
          }
          set({
            draft: { ...(s.draft ?? { origin: "manual" as const }), trip: next, changedStopIds: [...changed] },
            mode: "ITINERARY_EDITING",
            selectedStopId: op.type === "REMOVE_STOP" && s.selectedStopId === op.stopId ? null : s.selectedStopId,
          });
          return true;
        } catch (e) {
          if (e instanceof OperationError) get().showToast(e.message, { tone: "error" });
          return false;
        }
      },
      saveDraft: (message) => {
        const s = get();
        if (!s.draft) return;
        const wasAi = s.draft.origin === "ai";
        // Remember what was accepted and what was taken out, so later suggestions respect it.
        const before = new Set(s.trip.stops.map((x) => x.placeId));
        const after = new Set(s.draft.trip.stops.map((x) => x.placeId));
        const ctx = s.tripContext ?? emptyContext();
        const removed = [...before].filter((id) => !after.has(id) && !s.trip.stops.find((x) => x.placeId === id)?.constraint);
        const added = [...after].filter((id) => !before.has(id));
        const tripContext: TripContext = {
          ...ctx,
          accepted: [...new Set([...ctx.accepted.filter((id) => !removed.includes(id)), ...added])].slice(-30),
          avoid: [...new Set([...ctx.avoid.filter((id) => !added.includes(id)), ...removed])].slice(-30),
        };
        set({
          tripContext,
          history: [...s.history, s.trip].slice(-20),
          trip: { ...s.draft.trip, status: "draft" },
          draft: null,
          picker: null,
          pickerPreviewPlaceId: null,
          mode: "ITINERARY_REVIEW",
          returnMode: "ITINERARY_REVIEW",
          assistant: { ...s.assistant, phase: "idle", input: wasAi ? "" : s.assistant.input },
          confirmed: null,
        });
        get().showToast(typeof message === "string" ? message : wasAi ? "AI change applied." : "Changes saved.", { undo: true });
      },
      cancelDraft: () => {
        const s = get();
        set({
          draft: null,
          picker: null,
          pickerPreviewPlaceId: null,
          mode: "ITINERARY_REVIEW",
          assistant: { ...s.assistant, phase: "idle" },
          selectedStopId: s.trip.stops.some((x) => x.id === s.selectedStopId) ? s.selectedStopId : null,
        });
      },
      undo: () => {
        const s = get();
        if (s.draft) return get().cancelDraft();
        const prev = s.history[s.history.length - 1];
        if (!prev) return;
        set({ trip: prev, history: s.history.slice(0, -1), selectedStopId: null, detail: null, confirmed: null });
        get().showToast("Undone — previous itinerary restored.");
      },
      setStopLock: (stopId, locked) => {
        const s = get();
        const op: TripOperation = { type: "SET_LOCK", stopId, locked };
        if (s.draft) {
          get().applyDraftOp(op);
          return;
        }
        try {
          set({ history: [...s.history, s.trip].slice(-20), trip: applyOperation(s.trip, op), confirmed: null });
          get().showToast(locked ? "Locked — the planner won't move or remove it." : "Unlocked — you can now move or remove it.", { undo: true });
        } catch (e) {
          if (e instanceof OperationError) get().showToast(e.message, { tone: "error" });
        }
      },
      setStopQueue: (stopId, minutes) => {
        const s = get();
        const op: TripOperation = { type: "SET_QUEUE", stopId, minutes };
        if (s.draft) {
          get().applyDraftOp(op);
          return;
        }
        try {
          set({ history: [...s.history, s.trip].slice(-20), trip: applyOperation(s.trip, op), confirmed: null });
        } catch (e) {
          if (e instanceof OperationError) get().showToast(e.message, { tone: "error" });
        }
      },

      // ———————————————————————————————————————— trip memory
      forgetMemory: (key) => {
        const c = get().tripContext;
        if (c) set({ tripContext: forgetItem(c, key) });
      },
      clearTripMemory: () => {
        set({ tripContext: null });
        get().showToast("Trip memory cleared. Your stops are unchanged.");
      },

      // ———————————————————————————————————————— group planning (local simulation)
      openGroup: () => {
        const s = get();
        if (s.mode === "SIMULATED_NAVIGATION") return; // parked / planning only
        if (s.group) return;
        // Seed travelers from trip memory when we know them.
        const known = s.tripContext?.travelers.length ? s.tripContext.travelers : null;
        let g = Group.newGroupTrip(known ? known.map((t) => t.name) : undefined);
        if (known) known.forEach((t, i) => (g = Group.setBudget(g, g.travelers[i].id, t.budgetAmount)));
        set({ group: { ...g, requiredStops: s.tripContext?.requiredStops ?? [] } });
      },
      closeGroup: () => set({ group: null }),
      groupAddTraveler: (name) => set((s) => (s.group && s.group.travelers.length < 8 ? { group: Group.addTraveler(s.group, name.trim() || `Person ${String.fromCharCode(65 + s.group.travelers.length)}`) } : {})),
      groupRemoveTraveler: (id) => set((s) => (s.group && s.group.travelers.length > 1 ? { group: Group.removeTraveler(s.group, id) } : {})),
      groupSetBudget: (id, amount) => set((s) => (s.group ? { group: Group.setBudget(s.group, id, amount) } : {})),
      groupSuggest: (travelerId, placeId) => set((s) => (s.group ? { group: Group.suggest(s.group, travelerId, placeId) } : {})),
      groupVote: (travelerId, placeId, vote) => set((s) => (s.group ? { group: Group.vote(s.group, travelerId, placeId, vote) } : {})),
      groupSetThreshold: (n) => set((s) => (s.group ? { group: Group.setThreshold(s.group, n) } : {})),
      buildGroupTrip: async () => {
        const s = get();
        const g = s.group;
        if (!g || s.assistant.phase === "processing") return;
        const placeIds = Group.approvedPlaces(g);
        if (!placeIds.length) {
          get().showToast(`No place has ${g.minimumApprovalVotes} approvals yet.`, { tone: "error" });
          return;
        }
        const context = Group.groupContext(g, s.tripContext ?? emptyContext());
        set({ assistant: { ...s.assistant, phase: "processing", intent: "plan" }, mode: "PLANNING", planningSteps: [] });
        const sid = s.sessionId;
        try {
          const r = await requestTrip("Group trip from our approved places", undefined, { context, placeIds });
          if (get().sessionId !== sid) return; // the user moved to another trip meanwhile
          if (!r.ok) {
            set((st) => ({ assistant: { ...st.assistant, phase: "unsupported", message: r.error, suggestions: r.suggestions }, mode: "ITINERARY_REVIEW" }));
            return;
          }
          const cur = get();
          set({
            history: [...cur.history, cur.trip].slice(-20),
            trip: r.proposal.trip,
            draft: null,
            preferences: r.proposal.preferences,
            planningSteps: r.proposal.steps,
            tripContext: r.proposal.context ?? context,
            provider: r.provider,
            selectedStopId: null,
            detail: null,
            assistant: { ...cur.assistant, phase: "idle" },
            mode: "ITINERARY_REVIEW",
            returnMode: "ITINERARY_REVIEW",
            confirmed: null,
          });
          get().showToast("Group itinerary drafted from the approved places — check the plan status.", { undo: true });
        } catch (e) {
          if (get().sessionId !== sid) return;
          set((st) => ({ assistant: { ...st.assistant, phase: "error", message: `Something went wrong: ${(e as Error).message}. Your trip hasn't changed.` }, mode: "ITINERARY_REVIEW" }));
        }
      },
      openPicker: (picker) => {
        const auto = !get().draft;
        if (auto) get().startEditing();
        set({ picker, pickerPreviewPlaceId: null, detail: null, pickerAuto: auto || (get().pickerAuto && !!get().picker) });
      },
      closePicker: () => {
        const auto = get().pickerAuto;
        set({ picker: null, pickerPreviewPlaceId: null, pickerCandidates: [], pickerAuto: false });
        // Opened from a stop card: closing without a pick leaves the trip exactly as it was.
        if (auto && get().draft?.origin === "manual") get().cancelDraft();
      },
      previewPlace: (placeId) => set({ pickerPreviewPlaceId: placeId }),
      setPickerCandidates: (ids) => set({ pickerCandidates: ids }),
      requestFit: () => set((s) => ({ fitRequest: s.fitRequest + 1 })),
      commitPicker: (placeId) => {
        const s = get();
        if (!s.picker) return;
        const ok =
          s.picker.kind === "add"
            ? get().applyDraftOp({ type: "ADD_STOP", placeId, position: s.picker.position })
            : get().applyDraftOp({ type: "REPLACE_STOP", stopId: s.picker.stopId, newPlaceId: placeId });
        if (ok) {
          const st = get().draft?.trip.stops.find((x) => x.placeId === placeId);
          const auto = s.pickerAuto;
          set({ picker: null, pickerPreviewPlaceId: null, pickerCandidates: [], pickerAuto: false, selectedStopId: st?.id ?? null });
          get().ensurePlaceDetails([placeId]);
          if (auto) {
            // Ordinary, reversible replace/add: apply now, say so briefly, offer Undo.
            const name = getPlace(placeId).shortName ?? getPlace(placeId).name;
            const old = s.picker.kind === "replace" ? s.trip.stops.find((x) => x.id === (s.picker as { stopId: string }).stopId) : undefined;
            get().saveDraft(old ? `Replaced ${getPlace(old.placeId).shortName ?? getPlace(old.placeId).name} with ${name}. Route updated.` : `Added ${name}. Route updated.`);
            set({ selectedStopId: st?.id ?? null });
          }
        }
      },

      // ———————————————————————————————————————— routing
      ensureRoute: (placeIds) => {
        const sig = signatureOf(placeIds);
        const existing = get().routes[sig];
        if (existing) return; // loading, ready, or error (errors need an explicit retry)
        if (placeIds.length < 2) {
          // One-way trip with a single stop: nothing to drive.
          const result: RouteResult = { signature: sig, legs: [], provider: "none", source: "live", computedAt: new Date().toISOString() };
          set((s) => ({ routes: { ...s.routes, [sig]: { status: "ready", result } }, lastReadySignature: sig }));
          return;
        }
        const ctrl = new AbortController();
        controllers.get(sig)?.abort();
        controllers.set(sig, ctrl);
        set((s) => ({ routes: { ...s.routes, [sig]: { status: "loading", requestedAt: Date.now() } } }));
        requestRoute(placeIds, { simulateFailure: get().simulateRouteFailure, signal: ctrl.signal })
          .then((result) => {
            if (ctrl.signal.aborted) return;
            // The response only ever writes under its own signature (stale-safe).
            if (result.signature !== sig) return;
            set((s) => ({ routes: { ...s.routes, [sig]: { status: "ready", result } }, lastReadySignature: sig }));
          })
          .catch((e: Error) => {
            if (ctrl.signal.aborted) {
              // Drop the loading marker so a later view can request again.
              set((s) => {
                const r = { ...s.routes };
                if (r[sig]?.status === "loading") delete r[sig];
                return { routes: r };
              });
              return;
            }
            if (e instanceof BlockedError) get().noteBlocker(e.blocker);
            set((s) => ({ routes: { ...s.routes, [sig]: { status: "error", message: e.message } } }));
          })
          .finally(() => {
            if (controllers.get(sig) === ctrl) controllers.delete(sig);
          });
      },
      retryRoute: (sig) => {
        set((s) => {
          const r = { ...s.routes };
          delete r[sig];
          return { routes: r };
        });
        get().ensureRoute(sig.split(">"));
      },
      setSimulateRouteFailure: (v) => {
        // Clear cached errors so the new setting takes effect on retry.
        set((s) => ({
          simulateRouteFailure: v,
          routes: Object.fromEntries(Object.entries(s.routes).filter(([, e]) => e.status === "ready")),
        }));
        if (v) get().showToast("Demo: routing outage simulated. New routes will fail until you turn it off.", { tone: "error" });
      },

      // ———————————————————————————————————————— confirmation & navigation
      requestConfirmation: () => {
        const s = get();
        if (s.draft) return get().showToast("Save or cancel your edits before starting the trip.", { tone: "error" });
        set({ mode: "ROUTE_CONFIRMATION", confirmError: null, detail: null, picker: null, returnMode: s.mode === "ITINERARY_REVIEW" ? "ITINERARY_REVIEW" : "HOME" });
      },
      startRoute: () => {
        const s = get();
        if (s.draft) return get().showToast("Save or cancel your edits before starting the trip.", { tone: "error" });
        const route = routeFor(s, s.trip);
        const f = route ? validateTrip(s.trip, route.legs.map((l) => l.durationSeconds / 60), s.tripContext ?? undefined) : null;
        // Reservation needs, closures, budget or timing conflicts are shown before driving, never skipped.
        if (!route || !f || f.issues.some((i) => i.severity !== "info")) return get().requestConfirmation();
        get().confirmRoute();
      },
      confirmRoute: () => {
        const s = get();
        const trip = s.trip;
        const parsed = TripSchema.safeParse(trip);
        if (!parsed.success || trip.stops.length === 0) return set({ confirmError: "Add at least one stop before starting." });
        const route = routeFor(s, trip);
        if (!route) {
          const e = s.routes[routeSignature(trip)];
          return set({ confirmError: e?.status === "error" ? "The route couldn't be calculated. Retry routing first." : "The route is still being calculated…" });
        }
        set({
          confirmed: { trip: { ...trip, status: "confirmed" }, route },
          trip: { ...trip, status: "confirmed" },
          confirmError: null,
        });
        get().startNavigation();
      },
      startNavigation: () => {
        const s = get();
        if (!s.confirmed) return;
        set({
          mode: "SIMULATED_NAVIGATION",
          nav: { legIndex: 0, meters: 0, playing: false, arrived: false, closureHandled: [], closureStopId: closedTarget(s.confirmed, 0, []) },
          trip: { ...s.trip, status: "navigating" },
          selectedStopId: null,
          detail: null,
          parkingPlaceId: null,
          toast: null, // editing toasts (Undo etc.) don't belong on the driving screen
          assistant: { ...s.assistant, phase: "idle" },
        });
      },
      setNav: (patch) => set((s) => (s.nav ? { nav: { ...s.nav, ...patch } } : {})),
      advanceStop: () => {
        const s = get();
        if (!s.nav || !s.confirmed) return;
        const leg = s.confirmed.route.legs[s.nav.legIndex];
        set({ nav: { ...s.nav, meters: leg.distanceMeters, playing: false, arrived: true } });
      },
      continueFromStop: () => {
        const s = get();
        if (!s.nav || !s.confirmed) return;
        const next = s.nav.legIndex + 1;
        if (next >= s.confirmed.route.legs.length) return get().endNavigation();
        // Check demo opening hours before setting off; ask the driver first if the stop will be closed.
        const closure = closedTarget(s.confirmed, next, s.nav.closureHandled ?? []);
        set({ nav: { ...s.nav, legIndex: next, meters: 0, arrived: false, playing: !closure, closureStopId: closure } });
      },
      simulateClosure: () => {
        const s = get();
        if (!s.nav || !s.confirmed) return;
        // Only at the start of a leg (parked at a stop), so a reroute never jumps the car backwards.
        let { legIndex } = s.nav;
        if (s.nav.arrived) legIndex += 1;
        else if (s.nav.meters > 0) return get().showToast("Closure demo is available when parked at a stop.");
        const target = s.confirmed.trip.stops[legTarget(s.confirmed.trip, legIndex)];
        if (!target) return get().showToast(s.confirmed.trip.originId ? "No upcoming stop to close — you're heading home." : "No upcoming stop to close.");
        set({ nav: { ...s.nav, legIndex, meters: 0, arrived: false, playing: false, closureStopId: target.id } });
      },
      acceptClosureAlternative: (newPlaceId) => {
        const s = get();
        if (!s.nav || !s.confirmed || !s.nav.closureStopId) return;
        const stopId = s.nav.closureStopId;
        let next: Trip;
        try {
          next = applyOperation(s.confirmed.trip, { type: "REPLACE_STOP", stopId, newPlaceId, reason: "Open alternative suggested while driving." });
        } catch (e) {
          return get().showToast((e as Error).message, { tone: "error" });
        }
        next = { ...next, status: "navigating" };
        // Route is recalculated FROM the previous stop: restart this leg from its start once ready.
        const ids = routePlaceIds(next);
        get().ensureRoute(ids);
        set({
          history: [...s.history, s.trip].slice(-20),
          trip: next,
          nav: { ...s.nav, closureStopId: undefined, closureHandled: [...(s.nav.closureHandled ?? []), stopId], meters: 0, playing: false, arrived: false },
        });
        const waitForRoute = () => {
          const st = get();
          const e = st.routes[signatureOf(ids)];
          if (e?.status === "ready") {
            set({ confirmed: { trip: next, route: e.result } });
            if (get().nav) get().setNav({ playing: true });
            get().showToast(`Rerouted to ${getPlace(newPlaceId).name}.`);
          } else if (e?.status === "error") {
            get().showToast("Couldn't reroute — continuing with the original plan.", { tone: "error" });
            set({ trip: st.confirmed!.trip });
          } else setTimeout(waitForRoute, 150);
        };
        waitForRoute();
      },
      dismissClosure: () => {
        const s = get();
        if (!s.nav) return;
        set({ nav: { ...s.nav, closureStopId: undefined, closureHandled: [...(s.nav.closureHandled ?? []), s.nav.closureStopId ?? ""], playing: s.nav.legIndex > 0 } });
      },
      endNavigation: () => {
        const s = get();
        set({ mode: "ITINERARY_REVIEW", returnMode: "ITINERARY_REVIEW", nav: null, trip: { ...s.trip, status: "confirmed" } });
      },

      resetDemo: () => {
        controllers.forEach((c) => c.abort());
        controllers.clear();
        assistantAbort?.abort();
        const keep = get();
        set({ ...freshState(), placesLive: keep.placesLive, googleMock: keep.googleMock, mapsJsBlocker: keep.mapsJsBlocker, mapEngine: keep.mapEngine, placesRev: keep.placesRev + 1, hydrated: true });
      },
      newTrip: () => {
        const s = get();
        if (s.mode === "SIMULATED_NAVIGATION") return;
        assistantAbort?.abort(); // a reply still on its way belongs to the old trip
        openSeq++;
        const saved = snapshotSession(s);
        set({ sessions: sessionsWithActive(s), ...cleanSession(), sessionLoading: null });
        if (saved) get().showToast("Saved to History. New trip started.");
      },
      openSession: (id) => {
        const s = get();
        if (s.mode === "SIMULATED_NAVIGATION" || id === s.sessionId) return;
        const target = s.sessions.find((x) => x.id === id);
        if (!target) return;
        assistantAbort?.abort();
        const seq = ++openSeq;
        const finish = () => {
          if (seq !== openSeq) return; // another trip was opened (or New Trip) meanwhile
          const cur = get();
          set({
            sessions: sessionsWithActive(cur),
            ...cleanSession(),
            sessionId: target.id,
            sessionCreatedAt: target.createdAt,
            sessionUpdatedAt: target.updatedAt,
            messages: target.messages,
            trip: { ...target.trip, status: "draft" },
            draft: target.draft ? { trip: target.draft, origin: "manual", changedStopIds: [] } : null,
            preferences: target.preferences,
            planningSteps: target.planningSteps,
            tripContext: target.context,
            sessionLoading: null,
            mode: target.draft ? "ITINERARY_EDITING" : "ITINERARY_REVIEW",
            returnMode: "ITINERARY_REVIEW",
            assistant: { phase: "idle", intent: "revise", input: "" },
          });
          get().requestFit();
          get().ensurePlaceDetails((target.draft ?? target.trip).stops.map((x) => x.placeId));
        };
        // Only place IDs are saved (Google policy); names, photos and details are fetched again now.
        const missing = [...new Set([...target.trip.stops, ...(target.draft?.stops ?? [])].map((x) => x.placeId))].filter((pid) => !findPlace(pid));
        if (!missing.length) return finish();
        set({ sessionLoading: id });
        Promise.all(missing.map((pid) => fetchPlaceDetails(pid)))
          .then((places) => {
            if (seq !== openSeq) return;
            get().registerLivePlaces(places);
            finish();
          })
          .catch((e: Error) => {
            if (seq !== openSeq) return;
            if (e instanceof BlockedError) get().noteBlocker(e.blocker);
            set({ sessionLoading: null });
            get().showToast(`Couldn't reload this trip's places from Google: ${e.message}`, { tone: "error" });
          });
      },
      registerLivePlaces: (places) => {
        registerPlaces(places);
        set((s) => ({ placesRev: s.placesRev + 1 }));
      },
      ensurePlaceDetails: (ids) => {
        for (const id of ids) {
          // Catalogue place + working Google key: real Google photos of the exact matched place.
          if (!isLivePlaceId(id) && id !== "home" && get().placesLive && !photoMatches.has(id)) {
            photoMatches.add(id);
            fetchCatalogPhotos(id)
              .then((photos) => {
                if (photos?.length) {
                  setLivePhotos(id, photos);
                  set((s) => ({ placesRev: s.placesRev + 1 }));
                }
              })
              .catch((e: Error) => {
                photoMatches.delete(id);
                if (e instanceof BlockedError) get().noteBlocker(e.blocker);
              });
          }
          if (!isLivePlaceId(id) || findPlace(id)?.detailsLoaded || detailRequests.has(id)) continue;
          const p = fetchPlaceDetails(id)
            .then((place) => {
              get().registerLivePlaces([place]);
              set((s) => {
                const e = { ...s.placeErrors };
                delete e[id];
                return { placeErrors: e };
              });
            })
            .catch((e: Error) => {
              detailRequests.delete(id); // allow a retry later
              const b: GoogleBlocker = e instanceof BlockedError ? e.blocker : { api: "places", code: "network", message: "Place details couldn't be loaded.", fix: "Retry.", detail: e.message };
              if (e instanceof BlockedError) get().noteBlocker(b);
              set((s) => ({ placeErrors: { ...s.placeErrors, [id]: b } }));
            });
          detailRequests.set(id, p);
        }
      },
      noteBlocker: (b) => {
        if (["missing_server_key", "invalid_key", "api_not_enabled", "billing_disabled", "key_api_restricted", "key_referrer_restricted", "key_ip_restricted", "quota_exceeded", "permission_denied"].includes(b.code))
          set({ lastBlocker: b });
      },
      loadDesignExample: () => {
        const s = get();
        if (s.mode === "SIMULATED_NAVIGATION") return;
        if (s.placesLive) {
          // Live mode: the design's four destinations, resolved through Google Places (real Place IDs).
          set({ assistant: { ...s.assistant, intent: "plan", input: DESIGN_EXAMPLE_PROMPT } });
          void get().submitAssistant();
          return;
        }
        set({
          ...(hasContent(s.trip, s.draft?.trip ?? null) ? { sessions: sessionsWithActive(s), ...cleanSession() } : { history: [] }),
          trip: initialTrip(),
          tripContext: null,
          draft: null,
          selectedStopId: null,
          detail: null,
          confirmed: null,
          mode: "ITINERARY_REVIEW",
          returnMode: "ITINERARY_REVIEW",
          assistant: { ...s.assistant, phase: "idle", intent: "revise" },
        });
      },
    }),
    {
      name: "ai-trip-demo-v1",
      version: 2,
      // Rehydrated explicitly after mount (VehicleScreen) to keep SSR markup stable.
      skipHydration: true,
      storage: createJSONStorage(() => safeLocalStorage),
      partialize: (s) => ({
        // History = every saved trip, the active one included. Each trip keeps its own itinerary,
        // unsaved edits, preferences, memory and messages; nothing else (no UI state) is stored.
        sessions: sessionsWithActive(s),
        simulateRouteFailure: s.simulateRouteFailure,
      }),
      // v1 kept ONE trip with global preferences/memory: it becomes the first History entry.
      migrate: (persisted, version) => {
        const p = (persisted ?? {}) as Record<string, unknown>;
        if (version >= 2) return p;
        const legacy = (p.draft as { trip?: unknown } | null)?.trip ?? p.trip;
        const trip = TripSchema.safeParse(legacy);
        if (!trip.success || !trip.data.stops.length) return { sessions: [], simulateRouteFailure: p.simulateRouteFailure ?? false };
        const at = nowIso();
        const ctx = TripContextSchema.safeParse(p.tripContext);
        const session: TripSession = {
          id: newSessionId(),
          createdAt: at,
          updatedAt: at,
          title: sessionTitle(trip.data as Trip),
          destination: "San Diego",
          status: "planned",
          trip: { ...(trip.data as Trip), status: "draft" },
          draft: null,
          preferences: (p.preferences as TripPreferences | null) ?? null,
          context: ctx.success ? (ctx.data as TripContext) : null,
          planningSteps: Array.isArray(p.planningSteps) ? (p.planningSteps as string[]) : [],
          messages: [],
        };
        return { sessions: [session], simulateRouteFailure: p.simulateRouteFailure ?? false };
      },
      merge: (persisted, current) => {
        // First-use rule: every visit opens on the EMPTY map with a fresh trip. Saved trips are listed
        // in History (and under the AI prompt); none is restored or merged by itself. A damaged entry
        // is dropped on its own, the others survive.
        const p = persisted as { sessions?: unknown; simulateRouteFailure?: boolean } | undefined;
        return { ...current, sessions: validSessions(p?.sessions), simulateRouteFailure: p?.simulateRouteFailure ?? false, mode: "HOME", hydrated: true } as TripStore;
      },
      onRehydrateStorage: () => (state) => {
        if (state && !state.hydrated) useTripStore.setState({ hydrated: true });
      },
    },
  ),
);

// A trip's "last changed" time follows its own edits (itinerary, unsaved edits, memory, messages).
useTripStore.subscribe((s, prev) => {
  if (s.sessionId === prev.sessionId && (s.trip !== prev.trip || s.draft !== prev.draft || s.tripContext !== prev.tripContext || s.messages !== prev.messages))
    useTripStore.setState({ sessionUpdatedAt: nowIso() });
});
// Storage full or blocked: say so once. History stays in memory for this tab; nothing is dropped.
storageHooks.onFailure = () =>
  useTripStore.getState().showToast("Trips couldn't be saved on this device (storage unavailable). They stay here until this tab is closed.", { tone: "error" });

// ———————————————————————————————————————— derived selectors

export function useDisplayTrip() {
  return useTripStore((s) => s.draft?.trip ?? s.trip);
}

export function scheduleFor(s: Pick<State, "routes">, trip: Trip) {
  return computeSchedule(trip, routeFor(s, trip));
}

export { localAlternatives };
