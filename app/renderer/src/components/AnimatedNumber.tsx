import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/lib/motion";

/**
 * A figure that rolls to its new value instead of jumping (and counts up from `from` when it first appears).
 * It renders text only, so it can sit anywhere a number would, and re-renders only when that text changes.
 * Without a value it shows a dash.
 */
export function AnimatedNumber({ value, format, from, durationMs = 450 }: {
  value: number | undefined;
  format: (value: number) => string;
  /** Start of the first count; by default the figure appears at its value. */
  from?: number;
  durationMs?: number;
}) {
  const text = (n: number | undefined) => (n === undefined ? "—" : format(n));
  const current = useRef(value === undefined ? undefined : from ?? value);
  const [shown, setShown] = useState(() => text(current.current));

  useEffect(() => {
    const start = current.current;
    const set = (next: number | undefined) => {
      current.current = next;
      setShown(text(next));
    };
    if (value === undefined || start === undefined || start === value || prefersReducedMotion() || document.visibilityState !== "visible") {
      set(value);
      return;
    }
    const startedAt = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / durationMs);
      set(start + (value - start) * (1 - Math.pow(1 - progress, 3)));
      if (progress < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    // Frames stop coming when the window is covered: land on the value anyway.
    const landing = setTimeout(() => {
      cancelAnimationFrame(frame);
      set(value);
    }, durationMs + 120);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(landing);
    };
    // The formatter is expected to be stable in what it prints; the language changes with a full re-render.
  }, [value, durationMs]);

  // A change of language reformats the figure in place.
  const settled = current.current === value ? text(value) : shown;
  return <>{settled}</>;
}
