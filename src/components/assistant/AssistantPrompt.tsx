"use client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { useTripStore } from "@/store/trip-store";
import { GlassButton } from "../glass/GlassButton";
import { GlassInput, type FieldStatus } from "../glass/GlassInput";
import { IconClose } from "../icons";
import { TripHistoryList } from "../itinerary/TripHistory";

/**
 * The AI orb's panel: one question, one field, one button. The assistant decides whether the
 * request plans a new trip, changes this one, answers a question or shows parking.
 */
export function AssistantPrompt() {
  const assistant = useTripStore((s) => s.assistant);
  const mode = useTripStore((s) => s.mode);
  const provider = useTripStore((s) => s.provider);
  const empty = useTripStore((s) => s.trip.stops.length === 0 && !s.draft);
  const hasHistory = useTripStore((s) => s.sessions.length > 0);
  const { setAssistantInput, submitAssistant, closeAssistant } = useTripStore.getState();
  const inputRef = useRef<HTMLTextAreaElement | HTMLInputElement>(null);

  // The orb's panel is the one place to describe a trip — on the empty map too (there is no left panel then).
  const visible = (mode === "PREFERENCE_INPUT" || mode === "PLANNING" || mode === "AI_REVISION") && assistant.phase !== "idle" && assistant.phase !== "proposal";
  const processing = assistant.phase === "processing";
  const failed = assistant.phase === "error" || assistant.phase === "unsupported";
  const status: FieldStatus = processing ? "processing" : failed ? "error" : "idle";

  useEffect(() => {
    if (visible && !processing) setTimeout(() => inputRef.current?.focus(), 60);
  }, [visible, processing]);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAssistant();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, closeAssistant]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.section
          className="assistant glass-overlay"
          role="dialog"
          aria-label="Assistant"
          initial={{ opacity: 0, y: -12, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.99 }}
          transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          <header className="assistant__head">
            <h2 className="assistant__title">Where would you like to go?</h2>
            <button className="icon-btn" aria-label="Close assistant" onClick={closeAssistant}>
              <IconClose />
            </button>
          </header>

          <div className="assistant__row">
            <GlassInput
              ref={inputRef}
              value={assistant.input}
              onChange={setAssistantInput}
              onSubmit={() => void submitAssistant()}
              status={status}
              disabled={processing}
              ariaLabel="Tell me your plan"
              placeholder="Tell me your plan..."
              radius={12}
              className="assistant__field"
            />
            <GlassButton onClick={() => void submitAssistant()} disabled={processing || !assistant.input.trim()}>
              {empty ? "Plan Trip" : "Update Trip"}
            </GlassButton>
          </div>

          <div className="assistant__status" aria-live="polite">
            {processing && <p className="assistant__working">Planning your trip...</p>}
            {!processing && assistant.message && <p className={failed ? "assistant__error" : "assistant__note"}>{assistant.message}</p>}
          </div>
          {/* A fresh trip: earlier trips are one tap away, never applied to this one by themselves. */}
          {empty && hasHistory && !processing && (
            <div className="assistant__recent">
              <h3 className="assistant__recent-title">Recent trips</h3>
              <TripHistoryList limit={3} />
            </div>
          )}
          {/* Truthfulness: say plainly that no language model is connected (small, not a feature). */}
          <p className="assistant__source" title={provider?.label ?? "Rule-based planner (no language model)"}>
            Demo planner · no AI model connected
          </p>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
