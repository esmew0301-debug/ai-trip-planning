"use client";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@/lib/dnd-modifiers";
import { useEffect, useMemo, useRef, useState } from "react";
import { getPlace } from "@/data/san-diego-places";
import {
  computeSchedule,
  routeSignature,
} from "@/features/trip-editing/operations";
import { planCheck, stopIssue } from "@/features/trip-editing/plan-check";
import { formatClock, formatDurationLong, formatTripDate } from "@/lib/time";
import { routeFor, useTripStore } from "@/store/trip-store";
import type { Trip } from "@/types/trip";
import { GlassButton } from "../glass/GlassButton";
import { IconChevronDown, IconChevronLeft, IconChevronUp, IconHome, IconMenu, IconPlus, IconUndo } from "../icons";
import { Avatar } from "./Avatar";
import { GroupPanel, MemoryPanel, PlanStatus } from "./PlanInsights";
import { ScenicSummary } from "./ScenicSummary";
import { StopRow } from "./StopCard";
import { TripHistorySheet } from "./TripHistory";

function changeCount(a: Trip, b: Trip): number {
  let n = 0;
  const ai = a.stops.map((s) => s.id);
  const bi = b.stops.map((s) => s.id);
  const all = new Set([...ai, ...bi]);
  for (const id of all) {
    const x = ai.indexOf(id),
      y = bi.indexOf(id);
    if (x !== y) n++;
    else if (
      a.stops[x].plannedDurationMinutes !== b.stops[y].plannedDurationMinutes
    )
      n++;
  }
  return n;
}

// Kept across collapse/expand (the panel unmounts while it is a rail).
let savedScroll = 0;
let savedSummaryOpen = false;

export function TripPanel() {
  const mode = useTripStore((s) => s.mode);
  const trip = useTripStore((s) => s.trip);
  const draft = useTripStore((s) => s.draft);
  const routes = useTripStore((s) => s.routes);
  const selectedStopId = useTripStore((s) => s.selectedStopId);
  const history = useTripStore((s) => s.history);
  const planningSteps = useTripStore((s) => s.planningSteps);
  const assistantPhase = useTripStore((s) => s.assistant.phase);
  useTripStore((s) => s.placesRev); // re-render when Google details/photos arrive
  const a = useTripStore.getState();
  const [menuOpen, setMenuOpen] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [sheet, setSheet] = useState<"memory" | "history" | null>(null);
  const [summaryOpen, setSummaryOpenState] = useState(savedSummaryOpen);
  const setSummaryOpen = (v: boolean) => {
    savedSummaryOpen = v;
    setSummaryOpenState(v);
  };
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = savedScroll;
  }, []);
  const [reply, setReply] = useState("");
  const answering = assistantPhase === "processing";
  const tripContext = useTripStore((s) => s.tripContext);
  const group = useTripStore((s) => s.group);

  // Replace opened from a stop card is a one-step edit (applies with Undo): the panel stays in review.
  const pickerAuto = useTripStore((s) => s.pickerAuto && !!s.picker);
  const editing =
    !pickerAuto && (mode === "ITINERARY_EDITING" || (!!draft && draft.origin === "manual"));
  const proposal = draft?.origin === "ai" && assistantPhase === "proposal";
  const T = draft?.trip ?? trip;
  // Live mode: fetch every stop's details / matched Google photos up front, so the row thumbnails
  // show real photos without opening Details first (each place is requested once).
  const placesLive = useTripStore((s) => s.placesLive);
  const stopPlaceKey = T.stops.map((x) => x.placeId).join(",");
  useEffect(() => {
    if (placesLive && stopPlaceKey) useTripStore.getState().ensurePlaceDetails(stopPlaceKey.split(","));
  }, [placesLive, stopPlaceKey]);
  const route = routeFor({ routes }, T);
  const schedule = computeSchedule(T, route);
  const changed = new Set(draft?.changedStopIds ?? []);
  const check = useMemo(
    () => planCheck(T, route, tripContext),
    [T, route, tripContext],
  );
  const nChanges = draft ? changeCount(trip, draft.trip) : 0;

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const to = T.stops.findIndex((s) => s.id === e.over!.id);
    a.applyDraftOp({
      type: "MOVE_STOP",
      stopId: String(e.active.id),
      newPosition: to,
    });
    a.selectStop(String(e.active.id));
  };

  const routeEntry = T.stops.length ? routes[routeSignature(T)] : undefined;
  const roundTrip = !!T.originId;
  const scenic = T.mode === "scenic" && !!T.scenic;
  // Scenic road waypoints are part of the drive card, not stop cards.
  const isWaypoint = (placeId: string) =>
    getPlace(placeId).category === "waypoint";
  const nextQuestion = tripContext?.openQuestions[0];
  const visibleStops = T.stops.filter((s) => !isWaypoint(s.placeId)).length;
  const km = route ? Math.round(route.legs.reduce((x, l) => x + l.distanceMeters, 0) / 1000) : 0;
  const notable = check.feasibility.issues.filter((i) => i.severity !== "info").length;

  return (
    <aside
      className={`trip-panel glass-shell ${editing ? "is-editing" : ""}`}
      aria-label="Trip plan"
    >
      <header className="tp-head">
        <Avatar size={6.4} />
        <div className="tp-head__text">
          <h2 className="tp-title">
            {trip.title}
            {editing && <span className="tp-badge">Editing</span>}
            {proposal && (
              <span className="tp-badge tp-badge--ai">AI proposal</span>
            )}
          </h2>
          <p className="tp-date">{formatTripDate(trip.date)}</p>
        </div>
        <button
          className="icon-btn tp-collapse"
          aria-label="Collapse trip panel"
          title="Show more map"
          onClick={() => a.closePanel()}
          disabled={!!draft}
        >
          <IconChevronLeft />
        </button>
        <div className="tp-menu">
          <button
            className="icon-btn tp-menu__btn"
            aria-label="Trip menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <IconMenu />
          </button>
          {menuOpen && (
            <div
              className="tp-menu__list glass-overlay"
              role="menu"
              onClick={() => setMenuOpen(false)}
            >
              <button
                role="menuitem"
                onClick={() => a.closePanel()}
                disabled={!!draft}
              >
                Show map overview
              </button>
              <button
                role="menuitem"
                onClick={() => a.startEditing()}
                disabled={editing || proposal}
              >
                Edit trip
              </button>
              <button role="menuitem" onClick={() => a.openAssistant("revise")}>
                Ask AI to change the trip
              </button>
              <button
                role="menuitem"
                onClick={() => a.newTrip()}
                title="Saves this trip to History and starts a fresh one"
              >
                New trip
              </button>
              <button role="menuitem" onClick={() => setSheet("history")}>
                Trip history
              </button>
              <button
                role="menuitem"
                onClick={() => a.undo()}
                disabled={!history.length || !!draft}
              >
                Undo last change
              </button>
              <button role="menuitem" onClick={() => a.requestFit()}>
                Fit trip on map
              </button>
              <button
                role="menuitem"
                onClick={() => a.openGroup()}
                disabled={!!draft}
              >
                Group planning
              </button>
              <button role="menuitem" onClick={() => setSheet("memory")}>
                What the AI remembers
              </button>
              {planningSteps.length > 0 && (
                <button role="menuitem" onClick={() => setShowSteps((v) => !v)}>
                  {showSteps
                    ? "Hide how this plan was made"
                    : "How this plan was made"}
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <div className={`tp-sum ${summaryOpen ? "is-open" : ""}`}>
        <button
          className="tp-sum__line"
          onClick={() => !scenic && setSummaryOpen(!summaryOpen)}
          aria-expanded={scenic ? undefined : summaryOpen}
          aria-label={summaryOpen ? "Hide trip details" : "Show trip details"}
        >
          <span className="tp-sum__text">
            <strong>
              {visibleStops} stop{visibleStops === 1 ? "" : "s"}
            </strong>
            {schedule ? (
              <>
                {" "}
                · {formatDurationLong((schedule.returnMinutes - T.departMinutes) * 60)} ·{" "}
                {km} km
              </>
            ) : routeEntry?.status === "error" ? (
              " · Route unavailable"
            ) : (
              " · Calculating…"
            )}
            {notable > 0 && <span className="tp-sum__warn"> · {notable} to check</span>}
          </span>
          {!scenic && (summaryOpen ? <IconChevronUp /> : <IconChevronDown />)}
        </button>
        {summaryOpen && !scenic && (
          <div className="tp-sum__body">
            {!scenic && (
              schedule && (
                <p className="tp-summary__sub">
                  {formatDurationLong(schedule.drivingSeconds)} driving · leave {formatClock(T.departMinutes)} · {roundTrip ? "back" : "done"}{" "}
                  {formatClock(schedule.returnMinutes)}
                </p>
              )
            )}
            {!scenic && <PlanStatus trip={T} check={check} editing={editing} />}
          </div>
        )}
      </div>
      {showSteps && !editing && (
        <ul className="tp-steps">
          {planningSteps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}

      {nextQuestion && !editing && !proposal && (
        <form
          className="tp-question"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reply.trim() || answering) return;
            void a.answerQuestion(reply).then(() => setReply(""));
          }}
        >
          <label htmlFor="tp-reply">{nextQuestion}</label>
          <div className="tp-question__row">
            <input
              id="tp-reply"
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder={/time|when/i.test(nextQuestion) ? "e.g. 2 PM" : "Type your answer"}
              autoComplete="off"
              disabled={answering}
            />
            <GlassButton size="sm" type="submit" disabled={!reply.trim() || answering}>
              {answering ? "…" : "Send"}
            </GlassButton>
          </div>
        </form>
      )}
      <div className="tp-scroll" ref={scrollRef} onScroll={(e) => (savedScroll = e.currentTarget.scrollTop)}>
        {/* A scenic drive's highlights ARE its itinerary (its stops are road waypoints): main content, not a header. */}
        {scenic && <ScenicSummary trip={T} route={route} loading={routeEntry?.status === "loading" || !routeEntry} />}
        {!(scenic && T.stops.every((s) => isWaypoint(s.placeId))) && (
          <ol className="tp-list">
            {roundTrip && (
              <li className="tp-row tp-row--home">
                <span className="tl-icon tp-row__icon" aria-hidden>
                  <IconHome />
                </span>
                <div className="stop-card stop-card--home">
                  <h3 className="stop-card__name">Home</h3>
                  <p className="stop-card__when">Leave {formatClock(T.departMinutes)}</p>
                </div>
              </li>
            )}
            {editing && <AddHere position={0} />}
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={onDragEnd}
              modifiers={[restrictToVerticalAxis]}
            >
              <SortableContext
                items={T.stops.map((s) => s.id)}
                strategy={verticalListSortingStrategy}
              >
                {T.stops.map((stop, i) =>
                  isWaypoint(stop.placeId) ? null : (
                    <StopGroup key={stop.id} editing={editing} position={i + 1}>
                      <StopRow
                        stop={stop}
                        place={getPlace(stop.placeId)}
                        index={i}
                        count={T.stops.length}
                        editing={editing}
                        selected={stop.id === selectedStopId}
                        changed={changed.has(stop.id)}
                        schedule={schedule?.entries[i]}
                        issue={stopIssue(check.feasibility, stop.id)}
                        cost={check.cost.stops[i]}
                      />
                    </StopGroup>
                  ),
                )}
              </SortableContext>
            </DndContext>
            {roundTrip && (
              <li className="tp-row tp-row--home">
                <span className="tl-icon tp-row__icon" aria-hidden>
                  <IconHome />
                </span>
                <div className="stop-card stop-card--home">
                  <h3 className="stop-card__name">Home</h3>
                  {schedule && <p className="stop-card__when">Back around {formatClock(schedule.returnMinutes)}</p>}
                </div>
              </li>
            )}
          </ol>
        )}
        {T.stops.length === 0 && (
          <p className="tp-empty">
            No stops yet. Add one, or ask the assistant to plan a trip.
          </p>
        )}
      </div>

      <footer className="tp-foot">
        {editing || proposal ? (
          <>
            <span className="tp-foot__status" aria-live="polite">
              {proposal
                ? "Review the AI change"
                : nChanges
                  ? `${nChanges} change${nChanges > 1 ? "s" : ""} not saved`
                  : "No changes yet"}
            </span>
            <button
              className="text-btn"
              onClick={() => (proposal ? a.closeAssistant() : a.cancelDraft())}
            >
              Cancel
            </button>
            <GlassButton
              size="sm"
              onClick={() => a.saveDraft()}
              disabled={!proposal && nChanges === 0}
            >
              {proposal ? "Apply Change" : "Save Changes"}
            </GlassButton>
          </>
        ) : (
          <>
            <button
              className="icon-btn"
              aria-label="Undo last change"
              title="Undo last change"
              onClick={() => a.undo()}
              disabled={!history.length}
            >
              <IconUndo />
            </button>
            <button className="text-btn" onClick={() => a.startEditing()}>
              Edit Trip
            </button>
            <GlassButton
              size="sm"
              className="tp-go"
              onClick={() => a.startRoute()}
              disabled={!T.stops.length || mode === "ROUTE_CONFIRMATION"}
            >
              {scenic ? "Start Drive" : "Start Route"}
            </GlassButton>
          </>
        )}
      </footer>
      {sheet === "memory" && <MemoryPanel onClose={() => setSheet(null)} />}
      {sheet === "history" && <TripHistorySheet onClose={() => setSheet(null)} />}
      {group && mode !== "SIMULATED_NAVIGATION" && (
        <GroupPanel onClose={() => a.closeGroup()} />
      )}
    </aside>
  );
}

function StopGroup({
  children,
  editing,
  position,
}: {
  children: React.ReactNode;
  editing: boolean;
  position: number;
}) {
  return (
    <>
      {children}
      {editing && <AddHere position={position} />}
    </>
  );
}

function AddHere({ position }: { position: number }) {
  const openPicker = useTripStore((s) => s.openPicker);
  const picker = useTripStore((s) => s.picker);
  const active = picker?.kind === "add" && picker.position === position;
  return (
    <li className={`tp-add ${active ? "is-active" : ""}`}>
      <span className="tp-add__dot" aria-hidden />
      <button
        className="tp-add__btn"
        onClick={() => openPicker({ kind: "add", position })}
        aria-label={`Add a stop at position ${position + 1}`}
      >
        <IconPlus /> Add stop here
      </button>
    </li>
  );
}
