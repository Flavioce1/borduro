/** Motion helpers shared by the screens. Every one of them stands still when the system asks for reduced motion. */

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => { skipTransition?: () => void };
};

/**
 * Applies a change of the whole page (the theme) as a cross-fade when the browser can do it.
 * The change always happens: at once when motion is reduced or the window is hidden,
 * and after a short wait at the latest if the browser never calls back.
 */
export function crossFade(apply: () => void): void {
  const doc = document as ViewTransitionDocument;
  if (!doc.startViewTransition || prefersReducedMotion() || document.visibilityState !== "visible") {
    apply();
    return;
  }
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    apply();
  };
  try {
    const transition = doc.startViewTransition(once);
    setTimeout(() => {
      if (done) return;
      once();
      transition.skipTransition?.();
    }, 200);
  } catch {
    once();
  }
}
