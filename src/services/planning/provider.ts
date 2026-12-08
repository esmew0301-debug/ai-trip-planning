import "server-only";
import { serverKey } from "@/services/google/config";
import { LLMTripPlanner } from "@/services/llm/llm-planner";
import { DemoTripPlanner } from "./demo-planner";
import { GooglePlacesTripPlanner } from "./google-planner";
import type { TripPlanner } from "./planner";

const demo = new DemoTripPlanner();
const google = new GooglePlacesTripPlanner();
let llm: TripPlanner | undefined;

/**
 * Dependency-injection point (server env):
 * - PLANNER_PROVIDER=llm → the LLM adapter stub.
 * - otherwise, with GOOGLE_MAPS_SERVER_KEY → live Google Places planner (rule-based, no LLM).
 * - otherwise → offline preview (Demo Mode catalogue). The UI labels it as such.
 */
export function getPlanner(): TripPlanner {
  if (process.env.PLANNER_PROVIDER === "llm") return (llm ??= new LLMTripPlanner(process.env.LLM_API_KEY));
  return serverKey() ? google : demo;
}
