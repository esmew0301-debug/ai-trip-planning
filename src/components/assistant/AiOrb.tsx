"use client";
import { useTripStore } from "@/store/trip-store";

export type OrbState = "idle" | "ready" | "processing" | "responding" | "error" | "confirmation" | "driving";

export function useOrbState(): OrbState {
  return useTripStore((s) => {
    if (s.mode === "SIMULATED_NAVIGATION" && s.assistant.phase === "idle") return s.nav?.closureStopId ? "responding" : "driving";
    if (s.mode === "ROUTE_CONFIRMATION") return "confirmation";
    switch (s.assistant.phase) {
      case "processing":
        return "processing";
      case "proposal":
        return "responding";
      case "error":
      case "unsupported":
        return "error";
      case "input":
        return "ready";
      default:
        return "idle";
    }
  });
}

/**
 * Greg (upper-right): a solid, luminous blue sphere with two pill eyes. Tapping it stands in for
 * saying "Hey, Greg" — this prototype has no wake word or microphone.
 */
export function AiOrb() {
  const state = useOrbState();
  const open = useTripStore((s) => s.openAssistant);
  const close = useTripStore((s) => s.closeAssistant);
  const phase = useTripStore((s) => s.assistant.phase);
  const label = phase === "idle" ? "Hey, Greg (simulated voice activation)" : "Greg is open — tap to dismiss";
  return (
    <button
      className="ai-orb"
      data-state={state}
      aria-label={label}
      title={phase === "idle" ? "“Hey, Greg” — tap to talk (simulated: type what you'd say)" : "Dismiss Greg"}
      onClick={() => (phase === "idle" ? open() : close())}
    >
      <span className="ai-orb__body">
        <span className="ai-orb__glow" />
        <span className="ai-orb__rim" />
        <span className="ai-orb__spec" />
        <span className="ai-orb__eyes">
          <span className="ai-orb__eye" />
          <span className="ai-orb__eye" />
        </span>
      </span>
      <span className="ai-orb__ring" />
    </button>
  );
}
