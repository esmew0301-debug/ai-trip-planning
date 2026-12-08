/**
 * Constraint-aware planning model: travelers, budgets, required stops, sourced practical facts and
 * feasibility. One TripContext travels with the trip (store + planner), so the AI's "memory" and the
 * itinerary never diverge into two versions of the trip state.
 */

/** How much a fact can be trusted. Shown next to every price, booking or wait-time claim. */
/** "reported" = third-party listings or reviews (e.g. BringFido), not confirmed by the venue or an authority. */
export type DataConfidence = "verified" | "reported" | "estimated" | "user_provided" | "demo" | "unknown";

/** A value with its provenance. `value` is undefined when the fact is unknown. */
export type Sourced<T> = {
  value?: T;
  confidence: DataConfidence;
  /** Human-readable source, e.g. "Demo fixture", "Google Places price level", "You entered it". */
  source: string;
  /** ISO date the source was checked, when known. */
  checkedAt?: string;
  note?: string;
};

export type Traveler = {
  id: string;
  name: string;
  /** Spending limit for this trip, in `currency`. Undefined = use the group's per-person budget. */
  budgetAmount?: number;
  currency: string;
  preferences: string[];
};

/** Budget words are preference signals, never fixed dollar amounts. */
export type BudgetSignal = "low" | "moderate" | "luxury";

export type BudgetPreference = {
  /** Per-person amount (the default unit). */
  perPerson?: number;
  currency: string;
  signal?: BudgetSignal;
  /** How shared costs (parking, vehicle entry) are split. Only "equal" is implemented in the demo. */
  sharedSplit: "equal";
};

export type RequiredStopPurpose = "pickup" | "dropoff" | "reservation" | "appointment" | "other";

/** A hard constraint attached to a stop (airport pickup, reservation…). */
export type StopConstraint = {
  purpose: RequiredStopPurpose;
  /** The fixed time (minutes after midnight) the traveler must be there, if known. */
  scheduledMinutes?: number;
  /** Minutes to arrive before the scheduled time. */
  bufferMinutes: number;
  /** Locked stops are not removed or moved by the planner or AI without explicit user action. */
  locked: boolean;
  /** Who/what, e.g. "your friend". */
  label?: string;
  /** Assumptions the planner made (shown to the user). */
  assumptions: string[];
};

export type RequiredStop = {
  id: string;
  placeId: string;
  purpose: RequiredStopPurpose;
  /** "HH:MM" 24h, as entered/parsed. */
  scheduledTime?: string;
  locked: boolean;
};

export type MealKind = "breakfast" | "lunch" | "dinner" | "coffee";

/** Active-trip memory: everything the user told the AI that should survive follow-up requests. */
export type TripContext = {
  groupSize: number;
  travelers: Traveler[];
  budget: BudgetPreference;
  firstTimeVisitor: boolean;
  interests: string[];
  /** Place ids the user asked for by name. */
  mustVisit: string[];
  /** Place ids the user removed or rejected — not suggested again in this trip. */
  avoid: string[];
  /** Place ids the user accepted (saved AI changes). */
  accepted: string[];
  requiredStops: RequiredStop[];
  /** Meals the planner should cover when the time window spans them. */
  meals: { include: MealKind[]; skip: MealKind[] };
  availableMinutes?: number;
  startMinutes?: number;
  /** Assumptions made instead of asking (shown in "What the AI remembers"). */
  assumptions: string[];
  /** Missing essentials the planner would like the user to answer. */
  openQuestions: string[];
  /** Who is travelling (seniors, kids, stroller, dog, wheelchair) — only from explicit statements. */
  needs?: import("./experience").TravelerNeeds;
};

// ———————————————————————————————————————— group planning

export type Vote = "approve" | "not_interested" | "pending";

export type CandidatePlace = {
  placeId: string;
  proposedBy: string[];
  votes: Record<string, Vote>;
};

export type GroupTrip = {
  id: string;
  travelers: Traveler[];
  minimumApprovalVotes: number;
  candidatePlaces: CandidatePlace[];
  requiredStops: RequiredStop[];
};

// ———————————————————————————————————————— practical info & feasibility

export type ReservationStatus = "NOT_REQUIRED" | "RECOMMENDED" | "REQUIRED" | "UNKNOWN";

export type CostCategory = "admission" | "meal" | "coffee" | "parking" | "transport" | "other";

/** One cost line. `per: "person"` is charged to each participant, `per: "group"` is shared. */
export type CostItem = {
  category: CostCategory;
  label: string;
  per: "person" | "group";
  /** Range in currency units; min === max for a single figure. */
  min: number;
  max: number;
  confidence: DataConfidence;
  source: string;
};

export type WaitEstimate = {
  /** Planning scenarios in minutes — not predictions and never "live". */
  low: number;
  expected: number;
  high: number;
};

export type PracticalInfo = {
  ticketRequired: Sourced<boolean>;
  reservation: Sourced<ReservationStatus>;
  /** Official venue page (opens externally). Never a fake in-app booking. */
  bookingUrl?: Sourced<string>;
  ticketAvailability: Sourced<string>;
  costs: CostItem[];
  wait: Sourced<WaitEstimate>;
  /** Access buffer (walk from parking, security…) in minutes. */
  accessMinutes?: number;
};

export type FeasibilityStatus = "feasible" | "warning" | "infeasible" | "unknown";

export type FeasibilityCode =
  | "closed_on_arrival"
  | "near_closing"
  | "booking_required"
  | "booking_recommended"
  | "over_budget"
  | "group_over_budget"
  | "delay_risk"
  | "late_for_required"
  | "required_missing_time"
  | "over_time"
  | "price_unknown"
  | "meal_missing"
  | "needs_conflict";

export type FeasibilityIssue = {
  code: FeasibilityCode;
  severity: "info" | "warning" | "blocker";
  message: string;
  stopId?: string;
  /** Actions the UI can offer. */
  actions?: ("replace" | "move" | "more_time" | "remove_other" | "cheaper" | "booking_link" | "keep")[];
};

export type TripFeasibility = {
  status: FeasibilityStatus;
  issues: FeasibilityIssue[];
  /** Whether times came from real routes ("route") or the planner's estimate ("estimate"). */
  timing: "route" | "estimate" | "none";
};
