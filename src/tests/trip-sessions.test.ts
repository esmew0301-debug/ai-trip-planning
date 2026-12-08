/**
 * Independent trip sessions: New Trip starts fresh, History restores without merging, late replies
 * never land in another trip, pending questions stay with their trip. The store runs against the
 * real planning API handler (offline planner), so the context each request carries is the real one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { destinationOutsideArea } from "@/services/planning/service-area";
import { byRecent, sessionSummary, sessionTitle, upsertSession, validSessions, type TripSession } from "@/features/sessions/trip-sessions";
import type { Trip } from "@/types/trip";

const calls: { input: string; context: unknown }[] = [];
let gate: Promise<void> | null = null;

// What the planner itself receives (input + the memory it may build on), recorded on the server side.
vi.mock("@/services/planning/plan-request", async (orig) => {
  const real = await orig<typeof import("@/services/planning/plan-request")>();
  return {
    ...real,
    planFromText: vi.fn(async (input: string, prev?: unknown, placeIds?: string[]) => {
      calls.push({ input, context: prev });
      return real.planFromText(input, prev as never, placeIds);
    }),
  };
});

vi.mock("@/services/client", async (orig) => {
  const real = await orig<typeof import("@/services/client")>();
  const { POST: GREG } = await import("@/app/api/greg/route");
  return {
    ...real,
    requestRoute: vi.fn(() => new Promise(() => {})),
    fetchCatalogPhotos: vi.fn(async () => []),
    // Greg through the real API handler (offline interpreter + planner).
    requestGreg: vi.fn(async (req: unknown) => {
      if (gate) await gate;
      const res = await GREG(new Request("http://test/api/greg", { method: "POST", body: JSON.stringify(req) }));
      const json = await res.json();
      return json.ok ? { ok: true, turn: json.turn, interpreter: json.provider.interpreter } : { ok: false, error: json.error };
    }),
  };
});

const { useTripStore } = await import("@/store/trip-store");
const st = () => useTripStore.getState();
async function ask(text: string) {
  st().openAssistant("plan");
  st().setAssistantInput(text);
  await st().submitAssistant();
}
const ids = () => st().trip.stops.map((s) => s.placeId);
const TRIP_A = "Plan a low-budget San Diego trip with airport pickup, coffee, beaches, and seafood dinner.";

beforeEach(() => {
  calls.length = 0;
  gate = null;
  st().resetDemo();
});
afterEach(() => {
  gate = null;
});

describe("service area", () => {
  it("names another city, ignores San Diego and '-style' food", () => {
    expect(destinationOutsideArea("Plan a weekend in Chicago")).toBe("Chicago");
    expect(destinationOutsideArea("Plan a Los Angeles trip")).toBe("Los Angeles");
    expect(destinationOutsideArea(TRIP_A)).toBeUndefined();
    expect(destinationOutsideArea("Chicago-style pizza near Balboa Park")).toBeUndefined();
  });
});

describe("session helpers", () => {
  const trip = (n: number): Trip => ({ id: `t${n}`, title: "Trip Plan", date: "2026-07-29", departMinutes: 900, originId: "home", stops: [{ id: `s${n}`, placeId: "balboa-park", plannedDurationMinutes: 60 }], status: "draft", revision: 1 });
  const session = (id: string, at: string): TripSession => ({ id, createdAt: at, updatedAt: at, title: "x", destination: "San Diego", status: "planned", trip: trip(1), draft: null, preferences: null, context: null, planningSteps: [], messages: [] });

  it("upsert replaces only the same id and never another trip", () => {
    const list = [session("a", "2026-01-01"), session("b", "2026-01-02")];
    const next = upsertSession(list, { ...session("a", "2026-01-03"), title: "A2" });
    expect(next.map((s) => s.id)).toEqual(["a", "b"]);
    expect(next.find((s) => s.id === "b")).toBe(list[1]);
    expect(upsertSession(next, session("c", "2026-01-04")).map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(byRecent(next)[0].id).toBe("a");
  });

  it("a damaged entry is dropped, the rest of History survives", () => {
    const ok = validSessions([session("a", "2026-01-01"), { id: "broken", trip: 42 }, session("a", "2026-01-01"), session("b", "2026-01-02")]);
    expect(ok.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("title names the city and the main sight; summary is stops · date", () => {
    expect(sessionTitle(trip(1))).toBe("San Diego · Balboa Park");
    expect(sessionSummary({ trip: trip(1), draft: null })).toBe("1 stop · July 29");
  });
});

describe("Test A · two independent trips", () => {
  it("New Trip saves Trip A and the next request gets none of its memory", async () => {
    await ask(TRIP_A);
    expect(ids()).toContain("san-airport");
    expect(st().tripContext?.budget.signal).toBe("low"); // "low-budget" (hyphenated) is understood
    const a = st();
    expect(a.tripContext?.requiredStops.length).toBeGreaterThan(0);
    const aId = a.sessionId;

    st().newTrip();
    const fresh = st();
    expect(fresh.sessionId).not.toBe(aId);
    expect(fresh.trip.stops).toEqual([]);
    expect(fresh.tripContext).toBeNull();
    expect(fresh.preferences).toBeNull();
    expect(fresh.messages).toEqual([]);
    expect(fresh.history).toEqual([]);
    expect(fresh.parkingPlaceId).toBeNull();
    expect(fresh.mode).toBe("HOME");
    expect(fresh.sessions.map((s) => s.id)).toEqual([aId]);

    // Chicago: plainly out of area — no San Diego itinerary, no inherited constraints.
    await ask("Plan a weekend in Chicago");
    expect(st().trip.stops).toEqual([]);
    expect(st().assistant.greg?.say).toMatch(/San Diego only/);
    expect(calls.at(-1)!.context).toBeUndefined();

    // A real second trip: only what was asked, no airport pickup, no seafood, no budget.
    await ask("Plan a trip to Balboa Park and a museum");
    expect(calls.at(-1)!.context).toBeUndefined();
    expect(ids()).not.toContain("san-airport");
    expect(ids()).toContain("balboa-park");
    expect(st().tripContext?.requiredStops ?? []).toEqual([]);
    expect(st().tripContext?.budget.signal).toBeUndefined();
    expect(st().tripContext?.meals?.include ?? []).not.toContain("dinner");
    expect(st().preferences?.raw).toBe("Plan a trip to Balboa Park and a museum");
    expect((st().preferences?.recognized ?? []).join(" ")).not.toMatch(/budget|seafood|pickup|airport/i);
    expect(st().sessions.find((s) => s.id === aId)!.trip.stops.map((s) => s.placeId)).toContain("san-airport");
  });

  it("asking for a new plan while Trip A is open also starts a new trip (A goes to History)", async () => {
    await ask(TRIP_A);
    const aId = st().sessionId;
    await ask("Plan a trip to Balboa Park and a museum");
    expect(st().sessionId).not.toBe(aId);
    expect(calls.at(-1)!.context).toBeUndefined();
    expect(ids()).not.toContain("san-airport");
    expect(st().sessions.find((s) => s.id === aId)?.trip.stops.length).toBeGreaterThan(0);
    expect(st().history).toEqual([]); // Undo can't pull Trip A into this trip
  });
});

describe("Test B/C · History restores, never merges", () => {
  it("reopens Trip A exactly; a new trip after that is fresh and A is preserved", async () => {
    await ask(TRIP_A);
    const a = st();
    const aId = a.sessionId;
    const aStops = ids();
    const aContext = a.tripContext;
    const aPrefs = a.preferences;
    st().newTrip();
    await ask("Plan a trip to Balboa Park and a museum");
    const bId = st().sessionId;

    st().openSession(aId);
    expect(st().sessionId).toBe(aId);
    expect(ids()).toEqual(aStops);
    expect(st().tripContext).toEqual(aContext);
    expect(st().preferences).toEqual(aPrefs);
    expect(st().messages.map((m) => m.text)).toContain(TRIP_A);
    expect(st().sessions.find((s) => s.id === bId)?.trip.stops.map((s) => s.placeId)).toContain("balboa-park");

    st().newTrip(); // Test C
    expect(st().tripContext).toBeNull();
    await ask("Plan a trip to Balboa Park and a museum");
    expect(calls.at(-1)!.context).toBeUndefined();
    expect(st().sessions.find((s) => s.id === aId)!.trip.stops.map((s) => s.placeId)).toEqual(aStops);
    expect(new Set(st().sessions.map((s) => s.id)).size).toBe(st().sessions.length);
  });
});

describe("Test D · pending question stays with its trip", () => {
  it("Trip A's airport question is not in Trip B and returns with Trip A", async () => {
    await ask(TRIP_A);
    const aId = st().sessionId;
    expect(st().tripContext?.openQuestions.join(" ")).toMatch(/airport/i);
    st().newTrip();
    expect(st().tripContext).toBeNull();
    await ask("2:30 PM");
    expect(calls.at(-1)!.context).toBeUndefined(); // not read as Trip A's answer
    st().openSession(aId);
    expect(st().tripContext?.openQuestions.join(" ")).toMatch(/airport/i);
  });
});

describe("Test F · a late reply never lands in another trip", () => {
  it("Trip A's response after New Trip is dropped", async () => {
    let release!: () => void;
    gate = new Promise((r) => (release = r));
    st().openAssistant("plan");
    st().setAssistantInput(TRIP_A);
    const pending = st().submitAssistant();
    await new Promise((r) => setTimeout(r, 20));
    st().newTrip();
    const bId = st().sessionId;
    release();
    await pending;
    expect(st().sessionId).toBe(bId);
    expect(st().trip.stops).toEqual([]);
    expect(st().tripContext).toBeNull();
    expect(st().sessions).toEqual([]);
  });
});
