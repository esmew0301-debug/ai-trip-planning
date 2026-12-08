"use client";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { useTripStore } from "@/store/trip-store";
import { GlassButton } from "../glass/GlassButton";
import { GlassInput, type FieldStatus } from "../glass/GlassInput";
import { IconClose } from "../icons";
import { TripHistoryList } from "../itinerary/TripHistory";

/**
 * Greg — the in-car assistant, opened by "Hey, Greg" (the orb). Voice is simulated in this
 * prototype: the field takes what the driver would say; it is not a destination search. Greg
 * answers in a line, asks at most one question (with one-tap options), and does the change.
 * A speech-to-text engine would call `submitAssistant({ text })` with the transcript instead.
 */
export function AssistantPrompt() {
  const assistant = useTripStore((s) => s.assistant);
  const driving = useTripStore((s) => s.mode === "SIMULATED_NAVIGATION");
  const empty = useTripStore((s) => s.trip.stops.length === 0 && !s.draft);
  const hasHistory = useTripStore((s) => s.sessions.length > 0);
  const { setAssistantInput, submitAssistant, closeAssistant } = useTripStore.getState();
  const inputRef = useRef<HTMLTextAreaElement | HTMLInputElement>(null);

  const visible = assistant.phase !== "idle" && assistant.phase !== "proposal";
  const working = assistant.phase === "processing";
  const g = assistant.greg ?? {};
  const failed = !!g.failed;
  const status: FieldStatus = working ? "processing" : failed ? "error" : "idle";
  const title = g.say ?? (empty ? "Where would you like to go?" : driving ? "I'm listening." : "What would you like to change?");

  useEffect(() => {
    if (visible && !working) setTimeout(() => inputRef.current?.focus(), 60);
  }, [visible, working]);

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
          className={`assistant greg glass-overlay ${driving ? "greg--driving" : ""}`}
          role="dialog"
          aria-label="Greg"
          initial={{ opacity: 0, y: -12, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -8, scale: 0.99 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          <header className="assistant__head">
            <span className={`greg__wave ${working ? "is-working" : "is-listening"}`} aria-hidden>
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <div className="greg__heading">
              <p className="greg__kicker">{working ? "Greg" : "Greg · listening"}</p>
              <h2 className={`assistant__title ${failed ? "is-failed" : ""}`} aria-live="polite">
                {working ? (g.progress ?? "Working on it…") : title}
              </h2>
            </div>
            <button className="icon-btn" aria-label="Close Greg" onClick={closeAssistant}>
              <IconClose />
            </button>
          </header>

          {g.heard && (working || g.options || failed) && <p className="greg__heard">“{g.heard}”</p>}
          {!working && g.details && g.details.length > 0 && (
            <ul className="greg__details">
              {g.details.slice(0, driving ? 1 : 3).map((d) => (
                <li key={d}>{d}</li>
              ))}
            </ul>
          )}

          {!working && g.options && g.options.length > 0 && (
            <div className="greg__options" role="group" aria-label="Suggested answers">
              {g.options.slice(0, driving ? 3 : 5).map((o) => (
                <button key={o.label} className="greg__option" onClick={() => void submitAssistant({ text: o.reply })}>
                  {o.label}
                </button>
              ))}
            </div>
          )}

          <div className="assistant__row">
            <GlassInput
              ref={inputRef}
              value={working ? "" : assistant.input}
              onChange={setAssistantInput}
              onSubmit={() => void submitAssistant()}
              status={status}
              disabled={working}
              ariaLabel="What you'd say to Greg"
              placeholder={empty ? "Tell me your plan..." : "Say it to Greg..."}
              radius={12}
              className="assistant__field"
            />
            <GlassButton onClick={() => void submitAssistant()} disabled={working || !assistant.input.trim()}>
              Send
            </GlassButton>
          </div>

          {/* A fresh trip: earlier trips are one tap away, never applied to this one by themselves. */}
          {empty && hasHistory && !working && !driving && (
            <div className="assistant__recent">
              <h3 className="assistant__recent-title">Recent trips</h3>
              <TripHistoryList limit={3} />
            </div>
          )}
          {/* Truthfulness: no microphone and no language model in this prototype. */}
          <p className="assistant__source">Simulated voice — type what you&apos;d say · Demo interpreter, no AI model connected</p>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
