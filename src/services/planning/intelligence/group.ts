/**
 * GroupTripManager + VotingService — "everyone suggests, the group votes, AI builds a feasible plan".
 *
 * Local simulation for the demo (one device), but the data model is the multiplayer one: a
 * GroupTrip holds travelers, a shared candidate list with per-traveler votes, an approval threshold
 * and required logistical stops (which are never subject to votes).
 */
import type { CandidatePlace, GroupTrip, Traveler, TripContext, Vote } from "@/types/constraints";

export function newGroupTrip(names: string[] = ["Person A", "Person B", "Person C"]): GroupTrip {
  const travelers: Traveler[] = names.map((name, i) => ({ id: `t${i + 1}`, name, currency: "USD", preferences: [] }));
  return { id: `group_${Date.now().toString(36)}`, travelers, minimumApprovalVotes: defaultThreshold(travelers.length), candidatePlaces: [], requiredStops: [] };
}

/** Default: a simple majority (2 of 3, 3 of 4, 3 of 5…). */
export function defaultThreshold(n: number): number {
  return Math.max(1, Math.floor(n / 2) + 1);
}

export function addTraveler(g: GroupTrip, name: string): GroupTrip {
  const id = `t${Math.max(0, ...g.travelers.map((t) => parseInt(t.id.slice(1), 10) || 0)) + 1}`;
  const travelers = [...g.travelers, { id, name, currency: "USD", preferences: [] }];
  return {
    ...g,
    travelers,
    // existing candidates get a pending vote for the newcomer
    candidatePlaces: g.candidatePlaces.map((c) => ({ ...c, votes: { ...c.votes, [id]: "pending" } })),
  };
}

export function removeTraveler(g: GroupTrip, id: string): GroupTrip {
  const travelers = g.travelers.filter((t) => t.id !== id);
  return {
    ...g,
    travelers,
    minimumApprovalVotes: Math.min(g.minimumApprovalVotes, Math.max(1, travelers.length)),
    candidatePlaces: g.candidatePlaces
      .map((c) => {
        const votes = { ...c.votes };
        delete votes[id];
        return { ...c, votes, proposedBy: c.proposedBy.filter((p) => p !== id) };
      })
      .filter((c) => c.proposedBy.length > 0),
  };
}

export function setBudget(g: GroupTrip, id: string, amount: number | undefined): GroupTrip {
  return { ...g, travelers: g.travelers.map((t) => (t.id === id ? { ...t, budgetAmount: amount } : t)) };
}

/** A traveler suggests a place. Suggesting counts as their approval. */
export function suggest(g: GroupTrip, travelerId: string, placeId: string): GroupTrip {
  const existing = g.candidatePlaces.find((c) => c.placeId === placeId);
  if (existing) {
    return {
      ...g,
      candidatePlaces: g.candidatePlaces.map((c) =>
        c.placeId === placeId ? { ...c, proposedBy: [...new Set([...c.proposedBy, travelerId])], votes: { ...c.votes, [travelerId]: "approve" } } : c,
      ),
    };
  }
  const votes: Record<string, Vote> = Object.fromEntries(g.travelers.map((t) => [t.id, t.id === travelerId ? "approve" : "pending"]));
  return { ...g, candidatePlaces: [...g.candidatePlaces, { placeId, proposedBy: [travelerId], votes }] };
}

export function vote(g: GroupTrip, travelerId: string, placeId: string, v: Vote): GroupTrip {
  return { ...g, candidatePlaces: g.candidatePlaces.map((c) => (c.placeId === placeId ? { ...c, votes: { ...c.votes, [travelerId]: v } } : c)) };
}

export function setThreshold(g: GroupTrip, n: number): GroupTrip {
  return { ...g, minimumApprovalVotes: Math.max(1, Math.min(g.travelers.length, Math.round(n))) };
}

export type Tally = { approve: number; notInterested: number; pending: number; approvedBy: string[] };

export function tally(c: CandidatePlace, travelers: Traveler[]): Tally {
  const out: Tally = { approve: 0, notInterested: 0, pending: 0, approvedBy: [] };
  for (const t of travelers) {
    const v = c.votes[t.id] ?? "pending";
    if (v === "approve") {
      out.approve++;
      out.approvedBy.push(t.id);
    } else if (v === "not_interested") out.notInterested++;
    else out.pending++;
  }
  return out;
}

/** Candidates meeting the threshold, most-approved first. Meeting it does NOT guarantee feasibility. */
export function approvedPlaces(g: GroupTrip): string[] {
  return g.candidatePlaces
    .map((c) => ({ c, t: tally(c, g.travelers) }))
    .filter(({ t }) => t.approve >= g.minimumApprovalVotes)
    .sort((a, b) => b.t.approve - a.t.approve)
    .map(({ c }) => c.placeId);
}

/** The group's constraints as trip memory for the planner. */
export function groupContext(g: GroupTrip, base: TripContext): TripContext {
  const approved = approvedPlaces(g);
  return {
    ...base,
    groupSize: g.travelers.length,
    travelers: g.travelers,
    mustVisit: approved,
    requiredStops: [...base.requiredStops.filter((r) => !g.requiredStops.some((x) => x.id === r.id)), ...g.requiredStops],
  };
}
