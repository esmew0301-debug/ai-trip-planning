"use client";
import { useTripStore } from "@/store/trip-store";

export type OrbState = "idle" | "ready" | "processing" | "responding" | "error" | "confirmation" | "driving";

export function useOrbState(): OrbState {
  return useTripStore((s) => {
    if (s.mode === "SIMULATED_NAVIGATION") return s.nav?.closureStopId ? "responding" : "driving";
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

/** The AI assistant character (upper-right): a solid, luminous blue sphere with two pill eyes. */
export function AiOrb() {
  const state = useOrbState();
  const open = useTripStore((s) => s.openAssistant);
  const close = useTripStore((s) => s.closeAssistant);
  const phase = useTripStore((s) => s.assistant.phase);
  const label =
    state === "driving"
      ? "Assistant — voice only while driving (not in this demo)"
      : phase === "idle"
        ? "Open AI trip assistant"
        : "Close AI trip assistant";
  return (
    <button
      className="ai-orb"
      data-state={state}
      aria-label={label}
      title={state === "driving" ? "While driving the assistant is voice-only. Voice isn't part of this demo." : "AI trip assistant"}
      disabled={state === "driving"}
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
