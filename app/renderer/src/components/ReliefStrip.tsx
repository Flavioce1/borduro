import { useId, useMemo, type CSSProperties } from "react";
import type { CourseContext } from "../../../../src/coach/ahead";
import { hasRelief, nextClimbIn, reliefLines, reliefWindow, type NextClimb, type ReliefPoint, type ReliefWindow } from "../../../../src/race/relief";
import { t } from "../../../shared/i18n";
import { fmtDecimal, fmtInt, fmtKm } from "../format";

/** What the strip shows at one moment of the race. */
export interface Relief {
  course: CourseContext;
  window: ReliefWindow;
  climb: NextClimb | "none" | undefined;
}

/** The ends move by a few metres with each reading: rounded, the drawing holds still. */
const WINDOW_STEP_M = 100;
const steady = (m: number) => Math.round(m / WINDOW_STEP_M) * WINDOW_STEP_M;

/**
 * The strip for the rider's place on the course, or undefined when the road ahead is not known. `race` is absent in a
 * ride, which has no finish.
 */
export function reliefNow(course: CourseContext | undefined, race?: { distanceM: number; remainingM: number }): Relief | undefined {
  if (!course) return undefined;
  const window = reliefWindow(course.profile, course.positionM, race);
  if (!hasRelief(course.profile, course.positionM, window)) return undefined;
  return { course, window, climb: nextClimbIn(course.profile, course.positionM, window) };
}

/** Under a kilometre, metres rounded to 50: the position is not known better than that. */
const distance = (m: number) => (m < 975 ? `${fmtInt(Math.max(50, Math.round(m / 50) * 50))} m` : `${fmtKm(m)} km`);

const VIEW = 100;
/** Room above the highest point and under the lowest one, in % of the height. */
const TOP = 12;
const BOTTOM = 14;
const drawnY = (y: number) => VIEW - BOTTOM - y * (VIEW - TOP - BOTTOM);
const linePath = (line: ReliefPoint[]) => line.map((p, i) => `${i ? "L" : "M"}${(p.x * VIEW).toFixed(2)} ${drawnY(p.y).toFixed(2)}`).join("");
const areaPath = (line: ReliefPoint[]) => `${linePath(line)}L${((line.at(-1)?.x ?? 0) * VIEW).toFixed(2)} ${VIEW}L${((line[0]?.x ?? 0) * VIEW).toFixed(2)} ${VIEW}Z`;

/** Height of the drawing at `x`, undefined over a hole. */
function heightAt(lines: ReliefPoint[][], x: number): number | undefined {
  for (const line of lines) {
    const i = line.findIndex((p) => p.x >= x);
    const next = line[i];
    if (!next) continue;
    const previous = line[i - 1];
    if (!previous) return next.x - x < 1e-6 ? next.y : undefined;
    return previous.y + ((next.y - previous.y) * (x - previous.x)) / (next.x - previous.x);
  }
  return undefined;
}

/** The course from start to finish, the rider on it and the next climb: distance, length, grade. */
export function ReliefStrip({ relief, ride }: { relief: Relief; ride: boolean }) {
  const { profile, positionM } = relief.course;
  const { climb } = relief;
  const fromM = steady(relief.window.fromM);
  const toM = Math.max(fromM + WINDOW_STEP_M, steady(relief.window.toM));
  const lines = useMemo(() => reliefLines(profile, { fromM, toM }), [profile, fromM, toM]);
  const paths = useMemo(() => lines.map((line) => ({ line: linePath(line), area: areaPath(line) })), [lines]);
  const clip = useId();
  const share = (m: number) => Math.min(1, Math.max(0, (m - fromM) / (toM - fromM)));
  const at = share(positionM);
  const height = heightAt(lines, at);
  const next = typeof climb === "object" ? climb : undefined;

  return (
    <section className="relief" aria-label={t("Course relief")}>
      <p className="relief-caption">
        {next ? (
          <>
            <strong>{next.underway ? t("On the climb") : t("Climb in {distance}", { distance: distance(next.inM) })}</strong>
            <span>
              {next.underway
                ? t("{distance} left at {pct}%", { distance: distance(next.lengthM), pct: fmtDecimal(next.gradePct) })
                : t("{distance} at {pct}%", { distance: distance(next.lengthM), pct: fmtDecimal(next.gradePct) })}
            </span>
          </>
        ) : (
          <span>{climb === "none" ? (ride ? t("No climb left on this lap") : t("No climb left before the finish")) : t("Course relief")}</span>
        )}
      </p>
      <div className="relief-plot" style={{ "--at": at } as CSSProperties} aria-hidden>
        <svg viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="none">
          {next && (
            <clipPath id={clip}>
              <rect x={share(next.startM) * VIEW} y={0} width={(share(next.endM) - share(next.startM)) * VIEW} height={VIEW} />
            </clipPath>
          )}
          {paths.map((p, i) => <path key={i} className="area" d={p.area} />)}
          {next && paths.map((p, i) => <path key={i} className="climb" d={p.area} clipPath={`url(#${clip})`} />)}
          {paths.map((p, i) => <path key={i} className="line" d={p.line} />)}
        </svg>
        <i className="relief-ridden" />
        <div className="relief-rider">
          {height !== undefined && <i style={{ "--y": drawnY(height) / VIEW } as CSSProperties} />}
        </div>
      </div>
    </section>
  );
}
