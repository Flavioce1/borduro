/** Motion helpers shared by the screens. Every one of them stands still when the system asks for reduced motion. */

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

interface ViewTransitionLike {
  skipTransition?: () => void;
  ready?: Promise<unknown>;
  finished?: Promise<unknown>;
  updateCallbackDone?: Promise<unknown>;
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => ViewTransitionLike;
};

/**
 * A transition that is skipped (by us after the timeout, or by the browser when the theme changes again
 * before the fade ends) rejects its promises with an AbortError. The theme is applied either way, so the
 * rejections are expected: handle them instead of leaving unhandled rejections in the console.
 */
function quiet(transition: ViewTransitionLike): void {
  for (const promise of [transition.ready, transition.finished, transition.updateCallbackDone]) {
    promise?.catch(() => undefined);
  }
}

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
    quiet(transition);
    setTimeout(() => {
      if (done) return;
      once();
      transition.skipTransition?.();
    }, 200);
  } catch {
    once();
  }
}
