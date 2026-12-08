import { z } from "zod";

const lngLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const ManeuverStepSchema = z.object({
  instruction: z.string(),
  type: z.string(),
  modifier: z.string().optional(),
  name: z.string().optional(),
  exits: z.string().optional(),
  atMeters: z.number().nonnegative(),
  location: lngLat,
});

export const RouteLegSchema = z.object({
  fromPlaceId: z.string(),
  toPlaceId: z.string(),
  geometry: z.object({ type: z.literal("LineString"), coordinates: z.array(lngLat).min(2) }),
  distanceMeters: z.number().nonnegative(),
  durationSeconds: z.number().nonnegative(),
  steps: z.array(ManeuverStepSchema),
  status: z.enum(["routed", "fixture", "unavailable"]),
});

export const RouteResultSchema = z.object({
  signature: z.string(),
  legs: z.array(RouteLegSchema),
  provider: z.string(),
  source: z.enum(["live", "fixture", "mixed"]),
  computedAt: z.string(),
});

export const RouteRequestSchema = z.object({
  placeIds: z.array(z.string().min(1).max(300)).min(2).max(20),
  simulateFailure: z.boolean().optional(),
});

const StopConstraintSchema = z.object({
  purpose: z.enum(["pickup", "dropoff", "reservation", "appointment", "other"]),
  scheduledMinutes: z.number().min(0).max(1440).optional(),
  bufferMinutes: z.number().min(0).max(240),
  locked: z.boolean(),
  label: z.string().max(200).optional(),
  assumptions: z.array(z.string().max(400)).max(10),
});

export const TripStopSchema = z.object({
  id: z.string().min(1),
  placeId: z.string().min(1),
  plannedDurationMinutes: z.number().int().min(0).max(600),
  reason: z.string().optional(),
  reasonKind: z.enum(["preference", "suggestion", "user"]).optional(),
  notes: z.string().optional(),
  constraint: StopConstraintSchema.optional(),
  queueMinutes: z.number().min(0).max(600).optional(),
  queueSource: z.enum(["planner", "user"]).optional(),
  participants: z.array(z.string().max(40)).max(20).optional(),
  parking: z
    .object({
      optionId: z.string().max(300),
      placeId: z.string().max(300),
      name: z.string().max(200),
      walkMeters: z.number().min(0).max(20000).optional(),
      walkSeconds: z.number().min(0).max(20000).optional(),
      walkSource: z.enum(["route", "straight"]),
    })
    .optional(),
  role: z.string().max(40).optional(),
});

const LatLngSchema = z.object({ lat: z.number(), lng: z.number() });
const ScenicHighlightSchema = z.object({
  id: z.string().max(80),
  name: z.string().max(200),
  coordinate: LatLngSchema,
  kind: z.enum(["pass_by", "optional_stop"]),
  description: z.string().max(400).optional(),
  placeId: z.string().max(300).optional(),
});
export const ScenicDriveSchema = z.object({
  title: z.string().max(120),
  category: z.enum(["coastal", "city", "sunset", "night", "landmark"]),
  targetMinutes: z.number().min(0).max(1440),
  corridorIds: z.array(z.string().max(60)).max(12),
  highlights: z.array(ScenicHighlightSchema).max(20),
  originLabel: z.string().max(200),
  destinationLabel: z.string().max(200),
  roundTrip: z.boolean(),
  avoidHighways: z.boolean(),
});

const TravelerSchema = z.object({
  id: z.string().max(40),
  name: z.string().max(80),
  budgetAmount: z.number().min(0).max(100000).optional(),
  currency: z.string().max(8),
  preferences: z.array(z.string().max(80)).max(20),
});

export const TripContextSchema = z.object({
  groupSize: z.number().int().min(1).max(20),
  travelers: z.array(TravelerSchema).max(20),
  budget: z.object({
    perPerson: z.number().min(0).max(100000).optional(),
    currency: z.string().max(8),
    signal: z.enum(["low", "moderate", "luxury"]).optional(),
    sharedSplit: z.literal("equal"),
  }),
  firstTimeVisitor: z.boolean(),
  interests: z.array(z.string().max(40)).max(20),
  mustVisit: z.array(z.string().max(300)).max(20),
  avoid: z.array(z.string().max(300)).max(50),
  accepted: z.array(z.string().max(300)).max(50),
  requiredStops: z
    .array(
      z.object({
        id: z.string().max(300),
        placeId: z.string().max(300),
        purpose: z.enum(["pickup", "dropoff", "reservation", "appointment", "other"]),
        scheduledTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        locked: z.boolean(),
      }),
    )
    .max(5),
  meals: z.object({ include: z.array(z.enum(["breakfast", "lunch", "dinner", "coffee"])), skip: z.array(z.enum(["breakfast", "lunch", "dinner", "coffee"])) }),
  availableMinutes: z.number().min(0).max(1440).optional(),
  startMinutes: z.number().min(0).max(1440).optional(),
  assumptions: z.array(z.string().max(400)).max(20),
  openQuestions: z.array(z.string().max(400)).max(10),
  needs: z
    .object({
      seniors: z.boolean().optional(),
      limitedWalking: z.boolean().optional(),
      wheelchair: z.boolean().optional(),
      children: z.boolean().optional(),
      toddler: z.boolean().optional(),
      stroller: z.boolean().optional(),
      dog: z.boolean().optional(),
      serviceAnimal: z.boolean().optional(),
    })
    .optional(),
});

export const TripSchema = z.object({
  id: z.string(),
  title: z.string(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  departMinutes: z.number().min(0).max(1440),
  originId: z.string().nullable(),
  stops: z.array(TripStopSchema).max(16),
  status: z.enum(["draft", "confirmed", "navigating"]),
  revision: z.number().int().nonnegative(),
  mode: z.enum(["standard", "scenic"]).optional(),
  scenic: ScenicDriveSchema.optional(),
});

export const TripPreferencesSchema = z.object({
  raw: z.string(),
  interests: z.array(z.enum(["beach", "scenic", "sunset", "italian", "food", "coffee", "shopping", "park", "museum"])),
  availableMinutes: z.number().optional(),
  stopCount: z.number().optional(),
  minimizeDriving: z.boolean(),
  preferHighRating: z.boolean().optional(),
  namedPlaceIds: z.array(z.string()),
  recognized: z.array(z.string()),
});

export const TripOperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ADD_STOP"), placeId: z.string(), position: z.number().int().min(0), reason: z.string().optional(), constraint: StopConstraintSchema.optional(), minutes: z.number().min(0).max(600).optional() }),
  z.object({ type: z.literal("REMOVE_STOP"), stopId: z.string() }),
  z.object({ type: z.literal("REPLACE_STOP"), stopId: z.string(), newPlaceId: z.string(), reason: z.string().optional() }),
  z.object({ type: z.literal("MOVE_STOP"), stopId: z.string(), newPosition: z.number().int().min(0) }),
  z.object({ type: z.literal("ADJUST_DURATION"), stopId: z.string(), minutes: z.number().min(0).max(600) }),
  z.object({ type: z.literal("SET_LOCK"), stopId: z.string(), locked: z.boolean() }),
  z.object({ type: z.literal("SET_QUEUE"), stopId: z.string(), minutes: z.number().min(0).max(600) }),
  z.object({ type: z.literal("SET_SCENIC"), scenic: ScenicDriveSchema }),
  z.object({ type: z.literal("SET_DEPART"), minutes: z.number().min(0).max(1440) }),
  z.object({ type: z.literal("SET_STOP_TIME"), stopId: z.string().min(1), minutes: z.number().min(0).max(1440) }),
  z.object({ type: z.literal("SET_DURATION_EXACT"), stopId: z.string(), minutes: z.number().min(0).max(600) }),
  z.object({ type: z.literal("SET_PARKING"), stopId: z.string(), parking: TripStopSchema.shape.parking.unwrap().nullable() }),
]);

/** A place as exchanged with the browser. Live (Google) places are never persisted. */
export const PlaceSchema = z
  .object({
    id: z.string().min(1).max(300),
    name: z.string().max(300),
    coordinate: z.object({ lng: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) }),
    category: z.enum(["home", "beach", "scenic", "sunset", "italian", "restaurant", "coffee", "shopping", "park", "museum", "airport", "parking", "waypoint"]),
    tags: z.array(z.string().max(80)).max(40),
    visitMinutes: z.number().min(0).max(600),
    dataStatus: z.enum(["verified", "demo", "unknown", "google"]),
    photos: z
      .array(
        z.object({
          src: z.string().max(2000),
          alt: z.string().max(400),
          width: z.number().optional(),
          height: z.number().optional(),
          attributions: z.array(z.object({ displayName: z.string().max(200), uri: z.string().max(500).optional() })).max(5),
          source: z.enum(["google", "supplied"]),
        }),
      )
      .max(10)
      .optional(),
  })
  .passthrough();

export const TripRevisionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("operations"),
    operations: z.array(TripOperationSchema).min(1),
    summary: z.string(),
    details: z.array(z.string()),
    places: z.array(PlaceSchema).max(20).optional(),
    context: TripContextSchema.optional(),
  }),
  z.object({ kind: z.literal("unsupported"), message: z.string(), suggestions: z.array(z.string()) }),
  z.object({ kind: z.literal("context"), context: TripContextSchema, summary: z.string(), details: z.array(z.string()) }),
  z.object({ kind: z.literal("new-trip"), message: z.string() }),
  z.object({ kind: z.literal("answer"), message: z.string(), details: z.array(z.string()) }),
  z.object({ kind: z.literal("scenic"), message: z.string() }),
]);

export const TripProposalSchema = z.object({
  trip: TripSchema,
  preferences: TripPreferencesSchema,
  steps: z.array(z.string()),
  // Developer diagnostics (candidate comparison); passed through, never rendered.
  diagnostics: z.any().optional(),
  places: z.array(PlaceSchema).max(20).optional(),
  context: TripContextSchema.optional(),
});

export const PlanningRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("generate"),
    input: z.string().min(1).max(2000),
    context: TripContextSchema.optional(),
    /** Group planning: approved candidate places to build the itinerary from. */
    placeIds: z.array(z.string().max(300)).max(12).optional(),
  }),
  z.object({ action: z.literal("revise"), instruction: z.string().min(1).max(2000), trip: TripSchema, places: z.array(PlaceSchema).max(30).optional(), context: TripContextSchema.optional() }),
  z.object({ action: z.literal("alternatives"), stopId: z.string(), trip: TripSchema, places: z.array(PlaceSchema).max(30).optional(), context: TripContextSchema.optional() }),
]);

export const PlaceCandidateSchema = z.object({ placeId: z.string(), reason: z.string(), rankScore: z.number() });
