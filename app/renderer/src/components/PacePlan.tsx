import { ChevronDown } from "lucide-react";
import { useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { NoPlanReason, PacePlan, PacePlanResult, PaceSection } from "../../../../src/race/pacePlan";
import { t } from "../../../shared/i18n";
import { fmtDecimal, fmtDuration, fmtInt, fmtKm } from "../format";
import { Metric, Panel } from "./Shell";

/** The plan, or why there is none: the engine's reasons, and those only the screen knows. */
type ScreenReason = { reason: "other-game"; game: string } | { reason: "no-profile" };
export type PlanStatus = PacePlanResult | ({ ok: false } & ScreenReason);

function whyNoPlan(status: NoPlanReason | ScreenReason): string {
  switch (status.reason) {
    case "other-game": return t("No pace plan: Borduro does not know the courses of {game}.", { game: status.game });
    case "no-profile": return t("No pace plan: it needs your power profile.");
    case "doubtful-profile": return t("No pace plan: your power profile is incomplete.");
    case "no-weight": return t("No pace plan: enter your weight in Settings.");
    case "unknown-route": return t("No pace plan: you have not ridden this route yet.");
    case "passes-disagree": return t("No pace plan: your earlier rides here disagree.");
    case "unknown-start": return t("No pace plan: the start of this route is unknown.");
    case "partly-known": return t("No pace plan: only the first {km} km are known.", { km: fmtKm(status.knownM) });
    case "too-short": return t("No pace plan under 1 km: go flat out.");
  }
}

function sectionName({ kind, finale }: PaceSection): string {
  if (finale) return kind === "climb" ? t("Final climb") : t("Finale");
  return kind === "climb" ? t("Climb") : kind === "descent" ? t("Descent") : t("Flat");
}

/** "56 min" or "1 h 09 min": an estimate, without its seconds. */
function fmtAbout(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

/** One decimal, never "-0.0". */
const fmtGrade = (pct: number) => t("{pct}%", { pct: fmtDecimal(Math.round(pct * 10) / 10 || 0) });

const PANEL_ID = "pace-plan-panel";

/** In the card of the route detected: the plan in one line, with a way down to it, or why there is none. */
export function PacePlanLine({ status }: { status: PlanStatus }) {
  if (!status.ok) return <p className="w-full text-[13px] text-muted-foreground" data-testid="no-pace-plan">{whyNoPlan(status)}</p>;
  return (
    <div className="flex w-full items-center justify-between gap-2 text-sm">
      <p>{t("Pace plan: about {time} at {watts} W", { time: fmtAbout(status.plan.seconds), watts: fmtInt(status.plan.averageW) })}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => document.getElementById(PANEL_ID)?.scrollIntoView({ block: "center" })}>{t("See the plan")}</Button>
    </div>
  );
}

/** The race before it starts: the power to aim for on each stretch, the time it takes and the reserve it leaves. */
export function PacePlanPanel({ plan }: { plan: PacePlan }) {
  return (
    <Panel className="rise mt-6 grid grid-cols-1 gap-4" id={PANEL_ID} aria-labelledby="pace-plan" data-testid="pace-plan">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="section-title" id="pace-plan">{t("Pace plan")}</h2>
        <p className="text-[13px] text-muted-foreground">{t("Estimate")}</p>
      </div>
      <div className="figure-strip" data-columns="3">
        <Metric label={t("Estimated time")} value={`≈ ${fmtAbout(plan.seconds)}`} />
        <Metric label={t("Average power")} value={fmtInt(plan.averageW)} unit="W" />
        <Metric label={t("Reserve at the finish")} value={fmtInt(plan.finishReservePct)} unit="%" />
      </div>
      <PlanChart plan={plan} />
      <SectionTable sections={plan.sections} />
      <p className="text-[13px] text-muted-foreground">
        {t("Computed from your earlier rides on this route, your power profile and your weight, for a rider alone. In a group, the same power goes faster. Race moves are not in it: follow the coach once you have started.")}
      </p>
    </Panel>
  );
}

const VIEW = 100;
/** A flat course must look flat: the drawing never stretches less than this over its whole height, in metres. */
const MIN_RANGE_M = 40;
/** The highest bar stops short of the top, to leave room for its figure. */
const BAR_TOP = 0.78;

/**
 * Three plots on one distance axis, each with its own scale: the power of each stretch as bars from zero, the relief
 * under them, and the reserve from 0 to 100 %. The figures are HTML, so they keep their size when the panel narrows.
 */
function PlanChart({ plan }: { plan: PacePlan }) {
  const [active, setActive] = useState<number>();
  const { sections, startM, endM } = plan;
  const share = (m: number) => (m - startM) / (endM - startM);
  const peakW = Math.max(...sections.map((s) => s.powerW));
  const { relief, reserve } = useMemo(() => {
    // About one point every 2 px.
    const every = Math.max(1, Math.floor(plan.points.length / 400));
    const points = plan.points.filter((_, i) => i % every === 0 || i === plan.points.length - 1);
    const alts = points.map((p) => p.altM);
    const low = Math.min(...alts);
    const range = Math.max(MIN_RANGE_M, Math.max(...alts) - low);
    const line = (y: (p: PacePlan["points"][number]) => number) =>
      points.map((p, i) => `${i ? "L" : "M"}${(((p.m - plan.startM) / (plan.endM - plan.startM)) * VIEW).toFixed(2)} ${y(p).toFixed(2)}`).join("");
    return { relief: line((p) => 94 - ((p.altM - low) / range) * 84), reserve: line((p) => VIEW - Math.max(0, p.reservePct)) };
  }, [plan]);
  const hovered = active === undefined ? undefined : sections[active];

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const m = startM + ((event.clientX - box.left) / box.width) * (endM - startM);
    const i = sections.findIndex((s) => m <= s.endM);
    setActive(i < 0 ? sections.length - 1 : i);
  };
  const place = (s: PaceSection) => ({ left: `${share(s.startM) * 100}%`, width: `${(share(s.endM) - share(s.startM)) * 100}%` });

  return (
    <div className="plan-chart" role="img" aria-label={t("Power, relief and reserve along the course")} onPointerMove={onMove} onPointerLeave={() => setActive(undefined)}>
      {hovered && <i className="plan-active" style={place(hovered)} />}
      <p className="plan-label">{t("Power to aim for, watts")}</p>
      <div className="plan-power">
        {sections.map((s, i) => (
          <div key={s.startM} className="plan-section" data-kind={s.kind} data-active={i === active} style={{ ...place(s), "--h": (s.powerW / peakW) * BAR_TOP } as CSSProperties}>
            <span>{fmtInt(s.powerW)}</span>
            <i />
          </div>
        ))}
      </div>
      <p className="plan-label">{t("Course relief")}</p>
      <svg className="plan-relief" viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="none">
        <path className="area" d={`${relief}L${VIEW} ${VIEW}L0 ${VIEW}Z`} />
        <path className="line" d={relief} />
      </svg>
      <p className="plan-label">{t("Reserve left, 0 to 100%")}</p>
      <svg className="plan-reserve" viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="none">
        {[0, 50, 100].map((y) => <line key={y} className="grid" x1={0} x2={VIEW} y1={y} y2={y} />)}
        <path className="line" d={reserve} />
      </svg>
      <p className="plan-axis">
        <span>{fmtInt(0)} km</span>
        <span>{fmtKm((startM + endM) / 2)} km</span>
        <span>{fmtKm(endM)} km</span>
      </p>
      {hovered && (
        <div className="chart-tooltip" aria-hidden style={{ left: `clamp(180px, ${share((hovered.startM + hovered.endM) / 2) * 100}%, calc(100% - 180px))`, top: 0 }}>
          <span className="text-muted-foreground">{sectionName(hovered)} · {t("km {from} to {to}", { from: fmtKm(hovered.startM), to: fmtKm(hovered.endM) })}</span>
          <br />
          <strong>{fmtInt(hovered.powerW)} W</strong>
          <span className="text-muted-foreground"> · {fmtGrade(hovered.gradePct)} · {fmtDuration(hovered.seconds)} · {t("reserve {pct}%", { pct: fmtInt(hovered.reserveEndPct) })}</span>
        </div>
      )}
    </div>
  );
}

/** The same numbers for keyboard and screen-reader users, from the start to the finish. */
function SectionTable({ sections }: { sections: readonly PaceSection[] }) {
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="group -ml-2">
          {t("See the numbers")}
          <ChevronDown aria-hidden className="transition-transform group-data-[state=open]:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Table aria-label={t("Pace plan")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("Stretch")}</TableHead>
              {[t("From km"), t("Length"), t("Grade"), t("Power"), t("Duration"), t("Reserve at its end")].map((label) => (
                <TableHead key={label} scope="col" className="text-right">{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {sections.map((s) => (
              <TableRow key={s.startM}>
                <TableCell>{sectionName(s)}</TableCell>
                <TableCell className="text-right">{fmtKm(s.startM)}</TableCell>
                <TableCell className="text-right">{fmtKm(s.endM - s.startM)} km</TableCell>
                <TableCell className="text-right">{fmtGrade(s.gradePct)}</TableCell>
                <TableCell className="text-right font-[640]">{fmtInt(s.powerW)} W</TableCell>
                <TableCell className="text-right">{fmtDuration(s.seconds)}</TableCell>
                <TableCell className="text-right">{t("{pct}%", { pct: fmtInt(s.reserveEndPct) })}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CollapsibleContent>
    </Collapsible>
  );
}
