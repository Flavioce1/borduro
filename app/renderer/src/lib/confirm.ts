import { useEffect, useState } from "react";

/** The second click confirms only after this long: a double click is one gesture, not a decision. */
export const CONFIRM_DELAY_MS = 500;

/**
 * Two-step confirmation of an action that cannot be undone: a first click arms it, a second one runs it.
 * `disarmMs`: back to the first step on its own after this long.
 */
export function useConfirm(disarmMs?: number) {
  const [armedAt, setArmedAt] = useState<number>();
  useEffect(() => {
    if (armedAt === undefined || disarmMs === undefined) return;
    const id = setTimeout(() => setArmedAt(undefined), disarmMs);
    return () => clearTimeout(id);
  }, [armedAt, disarmMs]);
  return {
    armed: armedAt !== undefined,
    arm: () => setArmedAt(Date.now()),
    disarm: () => setArmedAt(undefined),
    confirm: (action: () => void) => {
      if (armedAt !== undefined && Date.now() - armedAt >= CONFIRM_DELAY_MS) action();
    },
  };
}
