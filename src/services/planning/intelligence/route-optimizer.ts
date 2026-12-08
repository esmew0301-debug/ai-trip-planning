/**
 * Whole-itinerary place selection for an ordered request (Home → Pickup → Coffee → Lunch → Beach →
 * Dinner → Home). The order is the user's and never changes; this chooses WHICH place fills each step.
 *
 * Method
 *  1. Hard constraints are applied by the caller when building each layer's candidates: right
 *     activity / cuisine, open at the planned time, needs (dog, wheelchair…), numeric budget caps.
 *  2. Every combination of candidates is scored as one complete route, including the drive home.
 *     Small requests (≤ 50 000 combinations) are enumerated exhaustively; larger ones use a beam search.
 *  3. Score (lower is better), in minutes of driving:
 *       Σ leg minutes × drive
 *     + Σ (prior − rating) × star            (better rated → lower score)
 *     + poorRating                            (if rating < poorBelow: never chosen only for being close)
 *     + unknownRating                         (no rating known: small uncertainty cost)
 *     + caller penalties (price over budget, …)
 *  Weights (see rankingWeights):
 *       less driving      drive 1.5 / min   star 10 (1 min of driving ≈ 0.15★ ≈ $2/person on a low budget)
 *       default           drive 0.6 / min   star 10
 *       good ratings      star 15, poor-rating penalty 40 instead of 25
 *     So with "less driving", a 0.2★ better place is worth about 1.3 extra minutes of driving, never 14.
 *  4. Leg times come from the measured road-network table (OSRM). Places outside it fall back to a
 *     labelled estimate, and the diagnostics say which source was used.
 */

export type Leg = { minutes: number; km: number; source: "road" | "estimate" };
export type DriveFn = (from: string, to: string) => Leg;

export interface Candidate {
  id: string;
  name: string;
  rating?: number;
  /** Number of ratings, when known: few ratings pull the rating toward the prior. */
  ratingCount?: number;
  /** Typical spend per person (demo price), for diagnostics. */
  cost?: number;
  /** Extra soft penalty from the caller (price over budget, cuisine fallback…), in minutes. */
  penalty?: number;
}

export interface Layer {
  role: string;
  /** One candidate for a fixed stop (airport pickup, a named place). */
  candidates: Candidate[];
}

export interface Weights {
  drive: number;
  star: number;
  prior: number;
  poorBelow: number;
  poorRating: number;
  unknownRating: number;
}

export function rankingWeights(p: { lessDriving: boolean; goodRatings?: boolean }): Weights {
  return {
    drive: p.lessDriving ? 1.5 : 0.6,
    star: p.goodRatings ? 15 : 10,
    prior: 4.4,
    poorBelow: 4,
    poorRating: p.goodRatings ? 40 : 25,
    unknownRating: 2,
  };
}

/** Score of a place on its own (no driving), in minutes. */
export function placeCost(c: Candidate, w: Weights): number {
  let s = c.penalty ?? 0;
  if (c.rating === undefined) return s + w.unknownRating;
  const k = 20;
  const eff = c.ratingCount !== undefined ? (c.rating * c.ratingCount + w.prior * k) / (c.ratingCount + k) : c.rating;
  s += (w.prior - eff) * w.star;
  if (c.rating < w.poorBelow) s += w.poorRating;
  return s;
}

export interface RouteSummary {
  ids: string[];
  driveMinutes: number;
  driveKm: number;
}

export interface CandidateDiagnostic {
  id: string;
  name: string;
  rating?: number;
  cost?: number;
  placeCost: number;
  /** Extra driving this place adds between the chosen neighbours (minutes). */
  detourMinutes: number;
  /** Best complete-route driving time with this place in this step. */
  bestRouteDriveMinutes?: number;
  chosen: boolean;
}

export interface RouteDiagnostics {
  evaluated: number;
  exhaustive: boolean;
  weights: Weights;
  legSource: "road" | "mixed" | "estimate";
  chosen: RouteSummary & { score: number };
  /** Same steps filled by the best-rated place each time, ignoring driving. */
  ratingOnly: RouteSummary;
  /** Same steps filled greedily by the place nearest the previous stop. */
  nearestNext: RouteSummary;
  layers: { role: string; candidates: CandidateDiagnostic[]; why: string }[];
}

const EXHAUSTIVE_LIMIT = 50_000;
const BEAM = 3_000;

function summarize(ids: string[], origin: string, end: string | undefined, drive: DriveFn): RouteSummary {
  const seq = [origin, ...ids, ...(end ? [end] : [])];
  let m = 0;
  let k = 0;
  for (let i = 1; i < seq.length; i++) {
    const l = drive(seq[i - 1], seq[i]);
    m += l.minutes;
    k += l.km;
  }
  return { ids, driveMinutes: Math.round(m), driveKm: Math.round(k * 10) / 10 };
}

/**
 * Choose one candidate per layer, in layer order, minimising the whole route's score.
 * `end` is where the day finishes (Home), so the drive back counts too.
 */
export function optimizeSequence(origin: string, layers: Layer[], end: string | undefined, drive: DriveFn, w: Weights): { ids: string[]; diagnostics: RouteDiagnostics } {
  const L = layers.filter((l) => l.candidates.length);
  const combos = L.reduce((n, l) => n * l.candidates.length, 1);
  const exhaustive = combos <= EXHAUSTIVE_LIMIT;
  const pc = L.map((l) => l.candidates.map((c) => placeCost(c, w)));
  const sources = new Set<Leg["source"]>();
  const leg = (a: string, b: string) => {
    const l = drive(a, b);
    sources.add(l.source);
    return l;
  };

  type State = { ids: string[]; score: number; drive: number };
  let states: State[] = [{ ids: [], score: 0, drive: 0 }];
  // best complete score / drive with candidate j in layer i (for diagnostics)
  const bestWith = L.map((l) => l.candidates.map(() => ({ score: Infinity, drive: Infinity })));
  let evaluated = 0;
  let best: State | undefined;

  for (let i = 0; i < L.length; i++) {
    const next: State[] = [];
    for (const s of states) {
      const from = s.ids.length ? s.ids[s.ids.length - 1] : origin;
      L[i].candidates.forEach((c, j) => {
        if (s.ids.includes(c.id)) return; // one visit per place
        const d = leg(from, c.id).minutes;
        next.push({ ids: [...s.ids, c.id], score: s.score + d * w.drive + pc[i][j], drive: s.drive + d });
      });
    }
    next.sort((a, b) => a.score - b.score);
    states = exhaustive ? next : next.slice(0, BEAM);
  }
  for (const s of states) {
    const tail = end ? leg(s.ids[s.ids.length - 1] ?? origin, end).minutes : 0;
    const total = { ...s, score: s.score + tail * w.drive, drive: s.drive + tail };
    evaluated++;
    if (!best || total.score < best.score) best = total;
    total.ids.forEach((id, i) => {
      const j = L[i].candidates.findIndex((c) => c.id === id);
      if (total.score < bestWith[i][j].score) bestWith[i][j] = { score: total.score, drive: total.drive };
    });
  }
  const ids = best?.ids ?? [];

  // Baselines for comparison: rating only, and nearest-next greedy.
  const ratingOnly: string[] = [];
  for (const l of L) {
    const c = [...l.candidates].filter((x) => !ratingOnly.includes(x.id)).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0];
    if (c) ratingOnly.push(c.id);
  }
  const nearest: string[] = [];
  for (const l of L) {
    const from = nearest[nearest.length - 1] ?? origin;
    const c = [...l.candidates].filter((x) => !nearest.includes(x.id)).sort((a, b) => leg(from, a.id).minutes - leg(from, b.id).minutes)[0];
    if (c) nearest.push(c.id);
  }

  const seq = [origin, ...ids, ...(end ? [end] : [])];
  const layerDiag = L.map((l, i) => {
    const prev = seq[i];
    const nxt = seq[i + 2];
    const cands: CandidateDiagnostic[] = l.candidates.map((c, j) => {
      const via = leg(prev, c.id).minutes + (nxt ? leg(c.id, nxt).minutes : 0);
      const direct = nxt ? leg(prev, nxt).minutes : 0;
      const bw = bestWith[i][j];
      return {
        id: c.id,
        name: c.name,
        rating: c.rating,
        cost: c.cost,
        placeCost: Math.round(pc[i][j] * 10) / 10,
        detourMinutes: Math.round((via - direct) * 10) / 10,
        bestRouteDriveMinutes: Number.isFinite(bw.drive) ? Math.round(bw.drive) : undefined,
        chosen: c.id === ids[i],
      };
    });
    return { role: l.role, candidates: cands.sort((a, b) => (bestWith[i][l.candidates.findIndex((c) => c.id === a.id)].score - bestWith[i][l.candidates.findIndex((c) => c.id === b.id)].score)), why: explainChoice(cands, best?.drive) };
  });
  return {
    ids,
    diagnostics: {
      evaluated,
      exhaustive,
      weights: w,
      legSource: sources.has("estimate") ? (sources.has("road") ? "mixed" : "estimate") : "road",
      chosen: { ...summarize(ids, origin, end, drive), score: Math.round((best?.score ?? 0) * 10) / 10 },
      ratingOnly: summarize(ratingOnly, origin, end, drive),
      nearestNext: summarize(nearest, origin, end, drive),
      layers: layerDiag,
    },
  };
}

/** One line: why the chosen place beat the best-rated and the closest alternatives. */
function explainChoice(c: CandidateDiagnostic[], bestDrive?: number): string {
  const ch = c.find((x) => x.chosen);
  if (!ch) return "no candidate";
  if (c.length === 1) return `${ch.name}: fixed stop`;
  const r = (x: CandidateDiagnostic) => (x.rating !== undefined ? `${x.rating.toFixed(1)}★` : "no rating");
  const parts = [`${ch.name} (${r(ch)}, +${ch.detourMinutes} min detour)`];
  const top = [...c].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0];
  if (top.id !== ch.id && top.bestRouteDriveMinutes !== undefined && bestDrive !== undefined)
    parts.push(`best-rated ${top.name} (${r(top)}) → route ${top.bestRouteDriveMinutes} min vs ${Math.round(bestDrive)} min`);
  const close = [...c].sort((a, b) => a.detourMinutes - b.detourMinutes)[0];
  if (close.id !== ch.id) parts.push(`closest ${close.name} (${r(close)}, +${close.detourMinutes} min) scores worse on rating/price`);
  return parts.join("; ");
}
