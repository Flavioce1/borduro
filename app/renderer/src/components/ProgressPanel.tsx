import { ChevronDown } from "lucide-react";
import { useState, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formOf, type Form } from "../../../../src/engine/load";
import { PROGRESS_WEEKS, type ProgressWeek, type RiderProgress } from "../../../../src/history/progress";
import { locale, t, tn } from "../../../shared/i18n";
import { fmtDecimal, fmtInt, fmtWindow } from "../format";
import { axisStep } from "../lib/axis";
import { useWidth } from "../lib/useWidth";
import { AnimatedNumber } from "./AnimatedNumber";
import { Metric, Panel } from "./Shell";

const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: "numeric", month: "short" });
const fmtSigned = (n: number) => n.toLocaleString(locale(), { maximumFractionDigits: 0, signDisplay: "exceptZero" });

function formLabel(form: Form): string {
  if (form === "fresh") return t("Rested");
  if (form === "normal") return t("Balanced");
  return form === "tired" ? t("Tired") : t("Very tired");
}

/** Training week after week: weekly load, fitness and fatigue when they can be trusted, and the latest records. */
export function ProgressPanel({ progress }: { progress: RiderProgress }) {
  const { weeks, days, records } = progress;
  const ridden = weeks.some((w) => w.rides > 0);
  const withoutPower = weeks.reduce((sum, w) => sum + w.ridesWithoutPower, 0);
  return (
    <Panel className="grid gap-4" aria-labelledby="progress">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="section-title" id="progress">{t("Progress")}</h2>
        {weeks.length > 1 && <p className="text-[13px] text-muted-foreground">{t("Last {n} weeks", { n: weeks.length })}</p>}
      </div>
      <TodayFigures progress={progress} />
      {ridden && weeks.length > 1 && <ProgressChart weeks={weeks} days={days} />}
      {!ridden && weeks.length > 0 && <p className="text-sm text-muted-foreground">{t("No rides in the last {n} weeks.", { n: weeks.length })}</p>}
      {withoutPower > 0 && (
        <p className="text-[13px] text-muted-foreground">
          {tn(withoutPower, "{n} ride without measured power is not in the load.", "{n} rides without measured power are not in the load.")}
        </p>
      )}
      {ridden && <WeekTable weeks={weeks} />}
      <Records records={records} />
    </Panel>
  );
}

/** Fitness, fatigue and freshness going into today, or why they are not shown. */
function TodayFigures({ progress: { days, gap } }: { progress: RiderProgress }) {
  const today = days.at(-1);
  if (gap || today?.chronic === undefined || today.acute === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        {gap === "no-power"
          ? t("Fitness and fatigue are hidden: too much of your recent riding has no measured power.")
          : gap === "few-weeks"
            ? t("Fitness and fatigue are hidden: they need rides with power in at least 4 of the last 6 weeks.")
            : t("Fitness and fatigue appear after 6 weeks of rides: before that, these averages would mean nothing.")}
      </p>
    );
  }
  const chronic = Math.round(today.chronic);
  const acute = Math.round(today.acute);
  return (
    <div className="figure-strip" data-columns="3">
      <Metric label={<span className="series-key">{t("Fitness")}</span>} value={<AnimatedNumber value={chronic} from={0} format={fmtInt} durationMs={700} />} />
      <Metric label={<span className="series-key" data-series="2">{t("Fatigue")}</span>} value={<AnimatedNumber value={acute} from={0} format={fmtInt} durationMs={700} />} />
      {/* From the rounded figures, so that the subtraction on screen is right. */}
      <Metric label={t("Freshness")} value={fmtSigned(chronic - acute)}>
        <p className="text-xs text-muted-foreground">{formLabel(formOf(today.chronic - today.acute))}</p>
      </Metric>
    </div>
  );
}

/** Until the panel is measured. */
const DEFAULT_WIDTH = 640;
const LEFT = 46;
const RIGHT = 18;
const LINES_H = 130;
const BARS_H = 78;
const TITLE_H = 24;

/** A value axis from zero: its top and its gridlines. */
function axis(peak: number, lines: number): { max: number; ticks: number[] } {
  const step = Math.max(1, axisStep(Math.max(peak, 1), lines));
  const count = Math.ceil((peak * 1.02) / step) || 1;
  return { max: count * step, ticks: Array.from({ length: count + 1 }, (_, i) => i * step) };
}

/**
 * Two plots on one time axis: fitness and fatigue day by day, then the load of each week. They have different units
 * (points per day, points per week), so each has its own scale. Days without a trusted value leave a hole in the lines.
 */
function ProgressChart({ weeks, days }: Pick<RiderProgress, "weeks" | "days">) {
  const [ref, measured] = useWidth();
  const width = measured || DEFAULT_WIDTH;
  const [active, setActive] = useState<number>();
  const known = days.filter((d) => d.chronic !== undefined);
  const hasLines = known.length > 1;
  const plotW = width - LEFT - RIGHT;
  const slot = plotW / weeks.length;
  const linesTop = TITLE_H;
  const barsTop = (hasLines ? linesTop + LINES_H + 14 : 0) + TITLE_H;
  const barsFloor = barsTop + BARS_H;
  const height = barsFloor + 26;

  const startMs = (weeks[0] as ProgressWeek).startMs;
  const spanMs = weeks.length * 7 * 86_400_000;
  const xOf = (ms: number) => LEFT + Math.min(1, Math.max(0, (ms - startMs) / spanMs)) * plotW;
  const daily = axis(Math.max(...known.flatMap((d) => [d.chronic ?? 0, d.acute ?? 0]), 0), 3);
  const weekly = axis(Math.max(...weeks.map((w) => w.load ?? 0)), 2);
  const yLine = (v: number) => linesTop + LINES_H * (1 - v / daily.max);
  const yBar = (v: number) => barsTop + BARS_H * (1 - v / weekly.max);

  const path = (key: "chronic" | "acute") => {
    let open = false;
    return days.map((d) => {
      const v = d[key];
      if (v === undefined) {
        open = false;
        return "";
      }
      const command = `${open ? "L" : "M"}${xOf(d.endMs).toFixed(1)},${yLine(v).toFixed(1)}`;
      open = true;
      return command;
    }).join(" ");
  };

  const barW = Math.min(26, slot * 0.72);
  const centre = (i: number) => LEFT + (i + 0.5) * slot;
  // A date needs about 50 units: label one week in two or more, counting back from the current one.
  const labelEvery = Math.ceil(54 / slot);
  const hovered = active === undefined ? undefined : weeks[active];

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = ((event.clientX - box.left) / box.width) * width;
    setActive(Math.min(weeks.length - 1, Math.max(0, Math.floor((x - LEFT) / slot))));
  };

  return (
    <div ref={ref} className="relative" onPointerMove={onMove} onPointerLeave={() => setActive(undefined)}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="power-chart"
        role="img"
        aria-label={hasLines ? t("Weekly training load, with fitness and fatigue") : t("Weekly training load")}
      >
        {hasLines && (
          <>
            <text className="axis-label" x={LEFT} y={11}>{t("Fitness and fatigue, load per day")}</text>
            <Grid ticks={daily.ticks} y={yLine} width={width} />
          </>
        )}
        <text className="axis-label" x={LEFT} y={barsTop - 13}>{t("Load per week")}</text>
        <Grid ticks={weekly.ticks} y={yBar} width={width} />
        {active !== undefined && <line className="crosshair" x1={centre(active)} x2={centre(active)} y1={hasLines ? linesTop : barsTop} y2={barsFloor} />}
        <g className="load-bars">
          {weeks.map((w, i) => {
            if (!w.load) return null;
            const y = Math.min(yBar(w.load), barsFloor - 1);
            const r = Math.min(4, barsFloor - y);
            const x = centre(i) - barW / 2;
            return (
              <path
                key={w.startMs}
                className="load-bar"
                data-current={i === weeks.length - 1}
                data-active={i === active}
                d={`M${x},${barsFloor} V${y + r} q0,${-r} ${r},${-r} h${barW - 2 * r} q${r},0 ${r},${r} V${barsFloor} Z`}
              />
            );
          })}
        </g>
        {hasLines && (
          <>
            <path className="curve" data-series="2" d={path("acute")} />
            <path className="curve" data-draw="true" pathLength={1} d={path("chronic")} />
          </>
        )}
        {weeks.map((w, i) => (weeks.length - 1 - i) % labelEvery === 0 && (
          <text key={w.startMs} className="axis-label" x={centre(i)} y={height - 8} textAnchor="middle">{fmtDay(w.startMs)}</text>
        ))}
      </svg>
      {hovered && active !== undefined && (
        <div
          className="chart-tooltip"
          aria-hidden
          // Above the plots, so that it hides no curve; kept inside the panel at both ends of the axis.
          style={{ left: `${Math.min(80, Math.max(20, (centre(active) / width) * 100))}%`, top: `${((hasLines ? linesTop : barsTop) / height) * 100}%` }}
        >
          <span className="text-muted-foreground">
            {active === weeks.length - 1 ? t("This week so far") : t("Week of {date}", { date: fmtDay(hovered.startMs) })}
          </span>
          <br />
          {t("Load")} <strong>{hovered.load === undefined ? t("no power") : fmtInt(hovered.load)}</strong>
          <span className="text-muted-foreground"> · {tn(hovered.rides, "{n} ride", "{n} rides")} · {fmtDecimal(hovered.hours)} h</span>
          {hovered.chronic !== undefined && hovered.acute !== undefined && (
            <>
              <br />
              <span className="series-key">{t("Fitness")} <strong>{fmtInt(hovered.chronic)}</strong></span>
              {" "}
              <span className="series-key ml-2" data-series="2">{t("Fatigue")} <strong>{fmtInt(hovered.acute)}</strong></span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Grid({ ticks, y, width }: { ticks: readonly number[]; y: (value: number) => number; width: number }) {
  return ticks.map((value) => (
    <g key={value}>
      <line className="grid-line" x1={LEFT} x2={width - RIGHT} y1={y(value)} y2={y(value)} />
      <text className="axis-label" x={LEFT - 8} y={y(value) + 4} textAnchor="end">{fmtInt(value)}</text>
    </g>
  ));
}

/** The same numbers for keyboard and screen-reader users, newest week first. */
function WeekTable({ weeks }: { weeks: readonly ProgressWeek[] }) {
  const orDash = (n: number | undefined) => (n === undefined ? "·" : fmtInt(n));
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="group -ml-2">
          {t("See the numbers")}
          <ChevronDown aria-hidden className="transition-transform group-data-[state=open]:rotate-180" />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <Table aria-label={t("Progress")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("Week")}</TableHead>
              {[t("Rides"), t("Riding time"), t("Load"), t("Fitness"), t("Fatigue")].map((label) => (
                <TableHead key={label} scope="col" className="text-right">{label}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {[...weeks].reverse().map((w) => (
              <TableRow key={w.startMs}>
                <TableCell>{fmtDay(w.startMs)}</TableCell>
                <TableCell className="text-right">{fmtInt(w.rides)}</TableCell>
                <TableCell className="text-right">{fmtDecimal(w.hours)} h</TableCell>
                <TableCell className="text-right font-[640]">{w.load === undefined ? t("no power") : fmtInt(w.load)}</TableCell>
                <TableCell className="text-right">{orDash(w.chronic)}</TableCell>
                <TableCell className="text-right">{orDash(w.acute)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CollapsibleContent>
    </Collapsible>
  );
}

function Records({ records }: Pick<RiderProgress, "records">) {
  return (
    <section className="grid gap-2 border-t border-border pt-4" aria-labelledby="recent-records">
      <h3 className="text-sm font-[620]" id="recent-records">{t("Recent records")}</h3>
      {!records?.length ? (
        <p className="text-sm text-muted-foreground">
          {records ? t("No new record in the last {n} weeks.", { n: PROGRESS_WEEKS }) : t("Records appear once you have 6 weeks of rides to compare.")}
        </p>
      ) : (
        <ul className="grid text-sm">
          {records.map((r) => (
            <li key={r.windowS} className="flex items-baseline gap-3 border-b border-border py-2 last:border-b-0">
              <span className="w-14 text-muted-foreground">{fmtWindow(r.windowS)}</span>
              <strong className="font-[640]">{fmtInt(r.watts)} W</strong>
              <span className="text-muted-foreground">{t("+{watts} W", { watts: fmtInt(r.gainW) })}</span>
              <span className="ml-auto text-xs text-muted-foreground">{fmtDay(r.dateMs)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
