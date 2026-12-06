import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "@/lib/motion";
import { t } from "../../../shared/i18n";
import { fmtInt } from "../format";
import { links, onLinksChange, onValue } from "../race/liveSensors";
import type { TrainerScene, TrainerStatus } from "../three/trainerScene";
import { TrainerIllustration } from "./TrainerIllustration";

/** A cadence reading older than this no longer drives the cranks. */
const CADENCE_FRESH_MS = 3000;

const sensorStatus = (): TrainerStatus =>
  links.power.state === "connected" ? "connected"
    : links.power.state === "searching" || links.power.state === "reconnecting" ? "searching"
    : "idle";

/**
 * The 3D home trainer, as the hero of a stage. The scene loads on demand and draws only while it can be seen:
 * it stops when the stage is hidden, scrolled away, or the window is in the background, and is released when
 * the screen goes away (so nothing of it runs during a race). The cranks follow the live cadence when a sensor
 * sends one, and idle otherwise. Without WebGL, the flat drawing stays in its place.
 */
export function TrainerHero({ className }: { className?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [liveRpm, setLiveRpm] = useState<number>();

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const still = prefersReducedMotion();
    let scene: TrainerScene | undefined;
    let canvas: HTMLCanvasElement | undefined;
    let gone = false;
    let frame = 0;
    let last = 0;
    let onScreen = false;
    let cadenceAt = 0;
    let shownRpm: number | undefined;

    const running = () => scene !== undefined && !still && onScreen && document.visibilityState === "visible" && document.hasFocus();
    const tick = (now: number) => {
      frame = 0;
      if (!scene || !running()) return;
      if (cadenceAt > 0 && performance.now() - cadenceAt > CADENCE_FRESH_MS) {
        cadenceAt = 0;
        scene.setCadence(undefined);
        if (shownRpm !== undefined) {
          shownRpm = undefined;
          setLiveRpm(undefined);
        }
      }
      scene.frame(last === 0 ? 0 : (now - last) / 1000);
      last = now;
      frame = requestAnimationFrame(tick);
    };
    const wake = () => {
      if (frame !== 0 || !running()) return;
      last = 0;
      frame = requestAnimationFrame(tick);
    };
    const size = () => {
      if (scene && element.clientWidth > 0 && element.clientHeight > 0) {
        scene.resize(element.clientWidth, element.clientHeight, window.devicePixelRatio || 1);
      }
    };

    const seen = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver((entries) => {
      onScreen = entries.some((entry) => entry.isIntersecting);
      wake();
    });
    if (seen) seen.observe(element);
    else onScreen = true;
    const resized = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(size);
    resized?.observe(element);
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("focus", wake);

    const onPointer = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return;
      scene?.setPointer(((event.clientX - box.left) / box.width) * 2 - 1, ((event.clientY - box.top) / box.height) * 2 - 1);
    };
    const onPointerLeave = () => scene?.setPointer(0, 0);
    element.addEventListener("pointermove", onPointer);
    element.addEventListener("pointerleave", onPointerLeave);

    const stopLinks = onLinksChange(() => {
      scene?.setStatus(sensorStatus());
      if (still) scene?.draw();
    });
    const stopValues = onValue((metric, value) => {
      if (metric !== "cadence") return;
      cadenceAt = performance.now();
      scene?.setCadence(value);
      const rounded = Math.round(value);
      if (rounded !== shownRpm) {
        shownRpm = rounded;
        setLiveRpm(rounded);
      }
    });

    void import("../three/trainerScene").then(
      ({ createTrainerScene }) => {
        if (gone) return;
        try {
          // A canvas of its own: once its WebGL context is released, a canvas cannot be drawn on again.
          canvas = document.createElement("canvas");
          canvas.setAttribute("aria-hidden", "true");
          scene = createTrainerScene(canvas);
          element.append(canvas);
          scene.setStatus(sensorStatus());
          size();
          setReady(true);
          wake();
        } catch {
          // No WebGL: the flat drawing stays.
          canvas?.remove();
          scene = undefined;
        }
      },
      () => undefined,
    );

    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      seen?.disconnect();
      resized?.disconnect();
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("focus", wake);
      element.removeEventListener("pointermove", onPointer);
      element.removeEventListener("pointerleave", onPointerLeave);
      stopLinks();
      stopValues();
      scene?.dispose();
      canvas?.remove();
      setReady(false);
    };
  }, []);

  return (
    <div className={className ? `stage-view ${className}` : "stage-view"} data-ready={ready}>
      <div ref={host} className="stage-art" role="img" aria-label={t("Home trainer with a road bike mounted on it")}>
        <TrainerIllustration />
      </div>
      {liveRpm !== undefined && (
        <p className="live-chip absolute bottom-3 left-3 z-10">
          <span className="status-dot" data-state="connected" aria-hidden />
          {t("{rpm} rpm live", { rpm: fmtInt(liveRpm) })}
        </p>
      )}
    </div>
  );
}
