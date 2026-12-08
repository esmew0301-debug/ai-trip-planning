"use client";
import { forwardRef } from "react";

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "neutral";
  size?: "md" | "sm";
  pill?: boolean;
};

/** Large primary action with the liquid-glass treatment. Small/utility buttons should NOT use this. */
export const GlassButton = forwardRef<HTMLButtonElement, Props>(function GlassButton(
  { variant = "primary", size = "md", pill, className, onPointerMove, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type="button"
      className={`glass-btn ${variant !== "primary" ? `glass-btn--${variant}` : ""} ${size === "sm" ? "glass-btn--sm" : ""} ${pill ? "glass-btn--pill" : ""} ${className ?? ""}`}
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty("--mx", `${((e.clientX - r.left) / r.width) * 100}%`);
        e.currentTarget.style.setProperty("--my", `${((e.clientY - r.top) / r.height) * 100}%`);
        onPointerMove?.(e);
      }}
      {...rest}
    />
  );
});
