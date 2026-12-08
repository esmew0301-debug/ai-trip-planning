"use client";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { BorderBeam } from "@/components/ui/border-beam";

export type FieldStatus = "idle" | "processing" | "error" | "complete";

type CommonProps = {
  value: string;
  onChange: (v: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  status?: FieldStatus;
  disabled?: boolean;
  ariaLabel: string;
  className?: string;
  autoFocus?: boolean;
  /** Corner radius in design px — must match the CSS radius so the light follows the stroke exactly. */
  radius?: number;
  /** AI inputs only: wrap the field in the animated BorderBeam (typing / processing). */
  beam?: boolean;
};

type BeamState = "off" | "typing" | "processing";

type Props = CommonProps & ({ multiline: true; rows?: number } | { multiline?: false; icon?: React.ReactNode });

/**
 * Glass text field with a light that travels along the input's actual perimeter while typing.
 *
 * - The ring is an SVG <rect> with the same corner radius as the field; pathLength=100 lets the
 *   dash animation follow straight edges and rounded corners continuously (no jumps).
 * - Typing state is toggled directly on the DOM (data-state) — no React re-render per keystroke.
 */
export const GlassInput = forwardRef<HTMLTextAreaElement | HTMLInputElement, Props>(function GlassInput(props, ref) {
  const { value, onChange, onSubmit, placeholder, status = "idle", disabled, ariaLabel, className, autoFocus, radius = 18, beam = false } = props;
  // Beam state changes at most twice per typing burst (start / settle), never per keystroke.
  const [beamState, setBeamStateRaw] = useState<BeamState>("off");
  const beamRef = useRef<BeamState>("off");
  const setBeam = useCallback(
    (b: BeamState) => {
      if (!beam || beamRef.current === b) return;
      beamRef.current = b;
      setBeamStateRaw(b);
    },
    [beam],
  );
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const field = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stopTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const focused = useRef(false);
  useImperativeHandle(ref, () => field.current!);

  // Keep the SVG ring geometry equal to the element's real pixel size.
  useLayoutEffect(() => {
    const el = wrap.current;
    const s = svg.current;
    if (!el || !s) return;
    const update = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) / 10;
      const r = Math.min(radius * rootPx, h / 2, w / 2) - 0.75;
      s.setAttribute("viewBox", `0 0 ${w} ${h}`);
      s.querySelectorAll("rect").forEach((rect) => {
        rect.setAttribute("x", "0.75");
        rect.setAttribute("y", "0.75");
        rect.setAttribute("width", String(Math.max(0, w - 1.5)));
        rect.setAttribute("height", String(Math.max(0, h - 1.5)));
        rect.setAttribute("rx", String(Math.max(0, r)));
      });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [radius]);

  // Status coming from the app (processing/error/complete) overrides typing state.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    if (status === "processing" || status === "error" || status === "complete") {
      // a pending "typing settled" timer must not overwrite the app's status
      clearTimeout(idleTimer.current);
      clearTimeout(stopTimer.current);
      el.dataset.state = status;
      el.dataset.active = status === "processing" ? "true" : "false";
      setBeam(status === "processing" ? "processing" : "off");
    } else {
      if (beamRef.current === "processing") setBeam("off");
      el.dataset.state = focused.current ? "focused" : "idle";
    }
  }, [status, setBeam]);

  useEffect(() => () => {
    clearTimeout(idleTimer.current);
    clearTimeout(stopTimer.current);
  }, []);

  const markTyping = () => {
    const el = wrap.current;
    if (!el || status === "processing") return;
    clearTimeout(idleTimer.current);
    clearTimeout(stopTimer.current);
    el.dataset.state = "typing";
    el.dataset.active = "true";
    setBeam("typing");
    idleTimer.current = setTimeout(() => {
      if (!wrap.current) return;
      wrap.current.dataset.state = focused.current ? "focused" : "idle";
      // keep the light moving while it fades so it never snaps back
      stopTimer.current = setTimeout(() => {
        if (wrap.current && wrap.current.dataset.state !== "typing" && wrap.current.dataset.state !== "processing") {
          wrap.current.dataset.active = "false";
          setBeam("off");
        }
      }, 650);
    }, 1100);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      onSubmit?.();
      return;
    }
    if (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete") markTyping();
  };

  const common = {
    ref: field,
    value,
    placeholder,
    disabled,
    "aria-label": ariaLabel,
    autoFocus,
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
      onChange(e.target.value);
      markTyping();
    },
    onKeyDown,
    onFocus: () => {
      focused.current = true;
      if (wrap.current && (wrap.current.dataset.state === "idle" || wrap.current.dataset.state === "error")) wrap.current.dataset.state = status === "error" ? "error" : "focused";
    },
    onBlur: () => {
      focused.current = false;
      if (wrap.current && wrap.current.dataset.state !== "processing" && wrap.current.dataset.state !== "error") wrap.current.dataset.state = "idle";
    },
  };

  const fieldEl = (
    <div
      ref={wrap}
      className={`glass-field ${props.multiline ? "" : "glass-field--compact"} ${beam ? "glass-field--beam" : ""} ${beam ? "" : (className ?? "")}`}
      data-state="idle"
      data-active="false"
      style={{ ["--field-radius" as string]: `${radius / 10}rem` }}
    >
      {!props.multiline && props.icon ? <span className="glass-field__icon">{props.icon}</span> : null}
      {props.multiline ? <textarea rows={props.rows ?? 3} {...common} /> : <input type="text" {...common} />}
      <svg ref={svg} className="glass-field__ring" aria-hidden="true">
        <rect className="ring-base" />
        <rect className="ring-light ring-light--tail" pathLength={100} />
        <rect className="ring-light ring-light--body" pathLength={100} />
        <rect className="ring-light ring-light--head" pathLength={100} />
      </svg>
    </div>
  );
  if (!beam) return fieldEl;
  // The beam is an overlay beside the field, not its parent: BorderBeam re-renders whenever its
  // children change, and as the field's parent that meant a re-render on every keystroke (and, with
  // border-beam 1.4.1, an extra state update each time — enough to hit React's update limit during
  // very fast typing). As a memoised sibling it renders only when the beam state changes.
  return (
    <div className={`ai-beam ${className ?? ""}`} data-beam-state={beamState}>
      {fieldEl}
      <BeamOverlay state={beamState} radius={radius} />
    </div>
  );
});

/** Cool blue / white beam on the field's rounded perimeter: travels while typing, runs faster while
 * the planner works, fades out when idle, complete or on error. Respects prefers-reduced-motion
 * (handled inside border-beam). */
const BeamOverlay = memo(function BeamOverlay({ state, radius }: { state: BeamState; radius: number }) {
  return (
    <BorderBeam
      className="ai-beam__overlay"
      style={{ position: "absolute", inset: 0 }}
      size="md"
      colorVariant="ice"
      staticColors
      theme="dark"
      active={state !== "off"}
      duration={state === "processing" ? 1.5 : 2.8}
      brightness={1.7}
      saturation={1.15}
      strength={1}
    >
      <div className="ai-beam__shape" style={{ borderRadius: `${radius / 10}rem` }} />
    </BorderBeam>
  );
});
