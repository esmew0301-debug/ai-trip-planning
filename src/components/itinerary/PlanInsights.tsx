"use client";
import { useState } from "react";
import { CONFIDENCE_LABEL } from "@/data/practical-info";
import { DESTINATIONS, findPlace, getPlace } from "@/data/san-diego-places";
import { bookingUrl, spendLabel, type PlanCheck } from "@/features/trip-editing/plan-check";
import { money } from "@/services/planning/intelligence/budget";
import { STATUS_LABEL } from "@/services/planning/intelligence/feasibility";
import * as Group from "@/services/planning/intelligence/group";
import { describeContext } from "@/services/planning/intelligence/preferences";
import { useTripStore } from "@/store/trip-store";
import type { CostCategory, FeasibilityIssue, Vote } from "@/types/constraints";
import type { Trip } from "@/types/trip";
import { IconClose } from "../icons";

const CATEGORY: Record<CostCategory, string> = {
  admission: "Admission",
  meal: "Meals",
  coffee: "Coffee & snacks",
  parking: "Parking",
  transport: "Transport",
  other: "Other",
};

const nameOf = (id: string) => findPlace(id)?.shortName ?? findPlace(id)?.name ?? "Place";

/**
 * Compact plan status under the travel-time summary: one spend line + one status line.
 * Details (issues with actions, per-traveler budgets, cost categories) only when expanded.
 */
export function PlanStatus({ trip, check, editing }: { trip: Trip; check: PlanCheck; editing: boolean }) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState<string[]>([]);
  const a = useTripStore.getState();
  const { feasibility: f, cost } = check;
  if (!trip.stops.length) return null;
  const issues = f.issues.filter((i) => !kept.includes(issueKey(i)));
  const notable = issues.filter((i) => i.severity !== "info");
  const status = f.status === "warning" && !notable.length ? "feasible" : f.status;
  const label = STATUS_LABEL[status];

  const act = (i: FeasibilityIssue, action: NonNullable<FeasibilityIssue["actions"]>[number]) => {
    const stop = trip.stops.find((s) => s.id === i.stopId);
    const name = stop ? getPlace(stop.placeId).name : "";
    switch (action) {
      case "keep":
        setKept((k) => [...k, issueKey(i)]);
        break;
      // Fixes go through Greg, like every other change (applied with Undo).
      case "replace":
        if (stop) void a.submitAssistant({ text: `Replace ${name}` });
        break;
      case "move":
        if (stop) void a.submitAssistant({ text: `Move ${name} first` });
        break;
      case "more_time":
        if (stop) void a.submitAssistant({ text: `Spend 15 more minutes at ${name}` });
        break;
      case "remove_other":
        void a.submitAssistant({ text: "Shorten the trip" });
        break;
      case "cheaper":
        void a.submitAssistant({ text: stop ? `Find something cheaper instead of ${name}` : "Make the plan cheaper" });
        break;
      case "booking_link":
        break;
    }
  };

  return (
    <div className={`tp-check tp-check--${status}`}>
      <button className="tp-check__line" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="tp-check__spend">{spendLabel(cost)}</span>
        <span className="tp-check__status">
          <span className="tp-check__dot" aria-hidden />
          {label}
          {notable.length > 0 && ` · ${notable.length} to check`}
        </span>
      </button>
      {open && (
        <div className="tp-check__body">
          {issues.length > 0 && (
            <ul className="tp-issues">
              {issues.map((i) => (
                <li key={issueKey(i)} className={`tp-issue tp-issue--${i.severity}`}>
                  <p>{i.message}</p>
                  {!!i.actions?.length && !editing && (
                    <div className="tp-issue__actions">
                      {i.actions.map((ac) =>
                        ac === "booking_link" ? (
                          i.stopId && bookingUrl(trip.stops.find((s) => s.id === i.stopId)?.placeId ?? "") ? (
                            <a key={ac} className="text-link" href={bookingUrl(trip.stops.find((s) => s.id === i.stopId)!.placeId)} target="_blank" rel="noopener noreferrer">
                              Official site
                            </a>
                          ) : null
                        ) : (
                          <button key={ac} className="text-link" onClick={() => act(i, ac)}>
                            {ACTION_LABEL[ac]}
                          </button>
                        ),
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {cost.travelers.length > 1 && (
            <table className="tp-budget">
              <tbody>
                {cost.travelers.map((t) => (
                  <tr key={t.traveler.id} className={t.over !== "no" ? "is-over" : ""}>
                    <th scope="row">{t.traveler.name}</th>
                    <td>{money(t.spend)}</td>
                    <td>{t.budget !== undefined ? `of $${t.budget}` : "no budget set"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {Object.keys(cost.byCategory).length > 0 && (
            <p className="tp-check__cats">
              Group total {money(cost.group)}:{" "}
              {(Object.entries(cost.byCategory) as [CostCategory, { min: number; max: number }][])
                .filter(([, r]) => r.max > 0)
                .map(([k, r]) => `${CATEGORY[k]} ${money({ min: Math.round(r.min), max: Math.round(r.max) })}`)
                .join(" · ") || "all free"}
            </p>
          )}
          <p className="tp-check__note">
            Prices: {CONFIDENCE_LABEL[cost.confidence].toLowerCase()} · shared parking is split evenly between the people at that stop · queue times are planning
            scenarios, not live{f.timing === "none" ? " · time checks wait for the route" : ""}.
          </p>
        </div>
      )}
    </div>
  );
}

const ACTION_LABEL: Record<string, string> = {
  replace: "Replace",
  move: "Move",
  more_time: "Adjust time",
  remove_other: "Edit stops",
  cheaper: "Cheaper option",
  keep: "Keep anyway",
};

const issueKey = (i: FeasibilityIssue) => `${i.code}:${i.stopId ?? ""}`;

/** "What the AI remembers" — review, forget single items, or clear everything for this trip. */
export function MemoryPanel({ onClose }: { onClose: () => void }) {
  const ctx = useTripStore((s) => s.tripContext);
  const { forgetMemory, clearTripMemory } = useTripStore.getState();
  const items = ctx ? describeContext(ctx, (id) => findPlace(id)?.name ?? id) : [];
  return (
    <section className="tp-sheet glass-overlay" aria-label="What the AI remembers">
      <header className="tp-sheet__head">
        <h3>What the AI remembers</h3>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <IconClose />
        </button>
      </header>
      <p className="tp-sheet__note">Used only for this trip. Cleared when you start a new trip — nothing is kept across trips.</p>
      {items.length ? (
        <ul className="tp-mem">
          {items.map((it) => (
            <li key={it.key}>
              <span>{it.text}</span>
              <button className="text-link" onClick={() => forgetMemory(it.key)} aria-label={`Forget: ${it.text}`}>
                Forget
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="tp-sheet__empty">Nothing yet. Budgets, group size, required stops and places you remove will show up here.</p>
      )}
      {ctx && (
        <button className="text-link tp-sheet__clear" onClick={clearTripMemory}>
          Clear all
        </button>
      )}
    </section>
  );
}

const VOTE_LABEL: Record<Vote, string> = { approve: "Yes", not_interested: "No", pending: "—" };
const NEXT_VOTE: Record<Vote, Vote> = { pending: "approve", approve: "not_interested", not_interested: "pending" };

/** Group planning — a local simulation: one device, every traveler's votes entered here. */
export function GroupPanel({ onClose }: { onClose: () => void }) {
  const g = useTripStore((s) => s.group);
  const busy = useTripStore((s) => s.assistant.phase === "processing");
  const a = useTripStore.getState();
  const [adding, setAdding] = useState("");
  const [by, setBy] = useState<string>("");
  if (!g) return null;
  const approved = new Set(Group.approvedPlaces(g));
  const suggester = by || g.travelers[0]?.id;
  const options = DESTINATIONS.filter((p) => p.category !== "airport" && !g.candidatePlaces.some((c) => c.placeId === p.id));

  return (
    <section className="tp-sheet tp-sheet--group glass-overlay" aria-label="Group planning">
      <header className="tp-sheet__head">
        <h3>Group planning</h3>
        <button className="icon-btn" aria-label="Close" onClick={onClose}>
          <IconClose />
        </button>
      </header>
      <p className="tp-sheet__note">Local simulation on this screen — votes for everyone are entered here. Required pickups are always kept, whatever the vote.</p>

      <div className="tp-group__travelers">
        {g.travelers.map((t) => (
          <label key={t.id} className="tp-group__traveler">
            <span>{t.name}</span>
            <span className="tp-group__budget">
              $
              <input
                type="number"
                inputMode="numeric"
                min={0}
                placeholder="—"
                value={t.budgetAmount ?? ""}
                aria-label={`${t.name}'s budget per person`}
                onChange={(e) => a.groupSetBudget(t.id, e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)))}
              />
            </span>
            {g.travelers.length > 1 && (
              <button className="text-link" onClick={() => a.groupRemoveTraveler(t.id)} aria-label={`Remove ${t.name}`}>
                Remove
              </button>
            )}
          </label>
        ))}
        <form
          className="tp-group__add"
          onSubmit={(e) => {
            e.preventDefault();
            a.groupAddTraveler(adding);
            setAdding("");
          }}
        >
          <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add traveler" aria-label="New traveler name" maxLength={30} />
        </form>
      </div>

      <label className="tp-group__threshold">
        Approve with
        <select value={g.minimumApprovalVotes} onChange={(e) => a.groupSetThreshold(Number(e.target.value))} aria-label="Votes needed">
          {g.travelers.map((_, i) => (
            <option key={i} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
        of {g.travelers.length} votes
      </label>

      <div className="tp-group__suggest">
        <select value={suggester} onChange={(e) => setBy(e.target.value)} aria-label="Suggested by">
          {g.travelers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select value="" onChange={(e) => e.target.value && a.groupSuggest(suggester, e.target.value)} aria-label="Suggest a place">
          <option value="">Suggest a place…</option>
          {options.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {g.candidatePlaces.length > 0 && (
        <table className="tp-votes">
          <thead>
            <tr>
              <th scope="col">Place</th>
              {g.travelers.map((t) => (
                <th key={t.id} scope="col">
                  {t.name.replace(/^Person /, "")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {g.candidatePlaces.map((c) => (
              <tr key={c.placeId} className={approved.has(c.placeId) ? "is-approved" : ""}>
                <th scope="row">{nameOf(c.placeId)}</th>
                {g.travelers.map((t) => {
                  const v = c.votes[t.id] ?? "pending";
                  return (
                    <td key={t.id}>
                      <button
                        className={`tp-vote tp-vote--${v}`}
                        onClick={() => a.groupVote(t.id, c.placeId, NEXT_VOTE[v])}
                        aria-label={`${t.name} on ${nameOf(c.placeId)}: ${v === "approve" ? "approve" : v === "not_interested" ? "not interested" : "not voted"}. Change vote.`}
                      >
                        {VOTE_LABEL[v]}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <footer className="tp-sheet__foot">
        <span>
          {approved.size} approved{g.requiredStops.length ? ` · ${g.requiredStops.length} required stop${g.requiredStops.length > 1 ? "s" : ""}` : ""}
        </span>
        <button className="text-link tp-sheet__build" disabled={!approved.size || busy} onClick={() => void a.buildGroupTrip()}>
          Build itinerary
        </button>
      </footer>
      <p className="tp-sheet__note">Approved doesn&apos;t mean it fits: the plan check will flag hours, time or budget conflicts after building.</p>
    </section>
  );
}
