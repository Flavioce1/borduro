import { afterEach, describe, expect, it, vi } from "vitest";
import { crossFade } from "../app/renderer/src/lib/motion";

const abort = (message: string) => Promise.reject(Object.assign(new Error(message), { name: "AbortError" }));

/** A minimal browser: a visible page, no reduced motion, and a view transition the browser skips. */
function fakeBrowser(skipped: () => object) {
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    startViewTransition: (update: () => void) => {
      update();
      return skipped();
    },
  });
}

describe("theme cross-fade", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("applies every change and leaves no unhandled rejection when a transition is skipped", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      fakeBrowser(() => ({
        skipTransition: () => undefined,
        ready: abort("Transition was skipped. New ViewTransition started"),
        finished: Promise.resolve(),
        updateCallbackDone: Promise.resolve(),
      }));
      const apply = vi.fn();
      crossFade(apply);
      crossFade(apply);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(apply).toHaveBeenCalledTimes(2);
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
