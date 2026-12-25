import { Activity, Bell, Check, ChevronDown, CircleHelp, Contrast, X, type LucideIcon } from "lucide-react";
import { useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { niceTimeStep, traceRows, type RaceTrace } from "../../../../src/live/trace";
import { t } from "../../../shared/i18n";
import { fmtClock, fmtInt } from "../format";
import { axis } from "../lib/axis";
import { prefersReducedMotion } from "../lib/motion";
import { useWidth } from "../lib/useWidth";

export type MarkKind = "go" | "partial" | "no" | "status" | "refused" | "alert";

/** A piece of advice placed on the curves. */
export interface AdviceMark {
  /** Element of the advice in the list below, focused when the mark is pressed. */
  targetId: string;
  atS: number;
  kind: MarkKind;
  /** What the mark is, in words: the verdict, or the subject of the alert. */
  label: string;
  text: string;
}

const MARK_ICONS: Record<MarkKind, LucideIcon> = { go: Check, partial: Contrast, no: X, status: Activity, refused: CircleHelp, alert: Bell };
const MARK_ORDER: MarkKind[] = ["go", "partial", "no", "status", "refused", "alert"];

const LEFT = 44;
const RIGHT = 12;
/** Room above each plot for its name. */
const TITLE_H = 26;
const PLOT_GAP = 12;
const AXIS_H = 24;
/** Side of a mark's target, and the height of a row of marks. */
const MARK_SIZE = 24;
const MARK_ROWS_MAX = 3;
/** Pieces of advice named by a mark that stands for several. */
const LISTED_MAX = 6;

type Series = readonly (number | null)[];

function extent(series: Series): [number, number] | undefined {
  const known = series.filter((v) => v !== null);
  return known.length > 0 ? [Math.min(...known), Math.max(...known)] : undefined;
}

/** The runs of consecutive readings: a hole in the readings stays a hole in the curve. */
function runs(series: Series): { from: number; values: number[] }[] {
  const found: { from: number; values: number[] }[] = [];
  let open: { from: number; values: number[] } | undefined;
  series.forEach((value, i) => {
    if (value === null) open = undefined;
    else if (open) open.values.push(value);
    else found.push((open = { from: i, values: [value] }));
  });
  return found;
}

interface Plot {
  name: string;
  unit: string;
  tone: "power" | "hr" | "reserve";
  series: Series;
  ticks: number[];
  top: number;
  height: number;
}

/** One mark: a piece of advice, or several too close together to have a mark each. */
interface PlacedMark {
  advice: [AdviceMark, ...AdviceMark[]];
  x: number;
  row: number;
}

/**
 * Marks too close to sit side by side go up a row. Once the rows are full, the mark at the top stands for the advice that
 * follows it as well: piled up, most marks of a long ride would be out of reach.
 */
function placeMarks(marks: readonly AdviceMark[], xFor: (atS: number) => number) {
  const placed: PlacedMark[] = [];
  const lastOfRow: PlacedMark[] = [];
  for (const mark of marks) {
    const x = xFor(mark.atS);
    const free = lastOfRow.findIndex((last) => x - last.x >= MARK_SIZE);
    const top = lastOfRow[MARK_ROWS_MAX - 1];
    if (free < 0 && top) {
      top.advice.push(mark);
      continue;
    }
    const next: PlacedMark = { advice: [mark], x, row: free < 0 ? lastOfRow.length : free };
    lastOfRow[next.row] = next;
    placed.push(next);
  }
  return { placed, rows: lastOfRow.length };
}

const several = (advice: PlacedMark["advice"]) => t("{n} pieces of advice", { n: advice.length });

/** What a mark is called: what the coach said, or the subjects of the advice it stands for. */
function markName(advice: PlacedMark["advice"]): string {
  const [first] = advice;
  const said = advice.length > 1
    ? `${several(advice)}. ${advice.slice(0, LISTED_MAX).map((mark) => mark.label).join(", ")}`
    : `${first.label}. ${first.text}`;
  return `${fmtClock(first.atS)}, ${said}`;
}

/**
 * The whole race on one time axis: power, heart rate and reserve, each on its own scale, with the coach's advice at
 * the moment it was given. The pointer or the arrow keys read the values; the table underneath gives them all.
 */
export function RaceCurves({ trace, marks, ride }: { trace: RaceTrace; marks: readonly AdviceMark[]; ride: boolean }) {
  const [ref, width] = useWidth();
  const [step, setStep] = useState<number>();
  /** The mark under the pointer or the keyboard, by its first piece of advice. */
  const [active, setActive] = useState<AdviceMark>();

  const count = trace.power.length;
  const endS = trace.startS + count * trace.stepS;
  const fromS = Math.min(trace.startS, ...marks.map((mark) => mark.atS));
  const toS = Math.max(endS, ...marks.map((mark) => mark.atS));
  const plotW = Math.max(1, width - LEFT - RIGHT);
  const xFor = (atS: number) => LEFT + ((atS - fromS) / (toS - fromS)) * plotW;
  const xOfStep = (i: number) => xFor(trace.startS + (i + 0.5) * trace.stepS);
  const stepAt = (atS: number) => Math.min(count - 1, Math.max(0, Math.floor((atS - trace.startS) / trace.stepS)));

  const { placed, rows } = placeMarks(marks, xFor);
  const laneH = rows * MARK_SIZE;
  const pointed = placed.find(({ advice }) => advice[0] === active)?.advice;

  const plots: Plot[] = [];
  let y = laneH;
  const addPlot = (plot: Omit<Plot, "top">) => {
    plots.push({ ...plot, top: y + TITLE_H });
    y += TITLE_H + plot.height + PLOT_GAP;
  };
  const [, peakPower] = extent(trace.power) ?? [0, 0];
  addPlot({ name: t("Power"), unit: "W", tone: "power", series: trace.power, ticks: axis(0, Math.max(peakPower, trace.cp), 5), height: 140 });
  const hrRange = extent(trace.hr);
  if (hrRange) addPlot({ name: t("Heart rate"), unit: "bpm", tone: "hr", series: trace.hr, ticks: axis(hrRange[0], hrRange[1], 3), height: 84 });
  const [lowestReserve] = extent(trace.reserve) ?? [0];
  addPlot({ name: t("Reserve"), unit: "%", tone: "reserve", series: trace.reserve, ticks: lowestReserve < 0 ? [Math.floor(lowestReserve / 50) * 50, 0, 50, 100] : [0, 50, 100], height: 84 });
  const floorY = y - PLOT_GAP;
  const height = floorY + AXIS_H;

  const everyS = niceTimeStep(toS - fromS, Math.max(2, plotW / 74));
  const times: number[] = [];
  for (let atS = Math.ceil(fromS / everyS) * everyS; atS <= toS; atS += everyS) times.push(atS);

  const shownStep = active ? stepAt(active.atS) : step;
  const shownX = active ? xFor(active.atS) : shownStep === undefined ? undefined : xOfStep(shownStep);
  const shownS = active ? active.atS : shownStep === undefined ? undefined : trace.startS + shownStep * trace.stepS;

  const valueText = (plot: Plot, i: number) => {
    const value = plot.series[i];
    if (value === null || value === undefined) return t("no reading");
    return plot.unit === "%" ? t("{percent}%", { percent: fmtInt(value) }) : `${fmtInt(value)} ${plot.unit}`;
  };
  const read = (i: number) => plots.map((plot) => `${plot.name} ${valueText(plot, i)}`).join(", ");

  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setStep(stepAt(fromS + (x / plotW) * (toS - fromS)));
  };
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const page = Math.max(1, Math.round(60 / trace.stepS));
    const now = step ?? 0;
    const next = { ArrowRight: now + 1, ArrowUp: now + 1, ArrowLeft: now - 1, ArrowDown: now - 1, PageUp: now + page, PageDown: now - page, Home: 0, End: count - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setStep(Math.min(count - 1, Math.max(0, next)));
  };
  const openAdvice = (mark: AdviceMark) => {
    const item = document.getElementById(mark.targetId);
    item?.focus({ preventScroll: true });
    item?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };

  const kinds = MARK_ORDER.filter((kind) => marks.some((mark) => mark.kind === kind));
  const kindNames: Record<MarkKind, string> = {
    go: t("Yes"), partial: t("Partly"), no: t("No"), status: t("Status"), refused: t("Not enough data"), alert: t("Alert"),
  };

  return (
    <section className="panel panel-pad min-w-0" aria-labelledby="report-curves" data-testid="race-curves">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 className="section-title" id="report-curves">{ride ? t("Ride curves") : t("Race curves")}</h2>
        {kinds.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground" aria-label={t("Advice on the curves")}>
            {kinds.map((kind) => (
              <li key={kind} className="inline-flex items-center gap-1.5"><MarkDisc kind={kind} />{kindNames[kind]}</li>
            ))}
            {placed.some(({ advice }) => advice.length > 1) && (
              <li className="inline-flex items-center gap-1.5"><span className="mark-disc" aria-hidden>2+</span>{t("Several")}</li>
            )}
          </ul>
        )}
      </div>
      <div ref={ref} className="race-curves mt-3" style={{ height }}>
        {width > 0 && (
          <>
            <svg width={width} height={height} aria-hidden>
              {placed.map(({ advice: [first], x, row }) => (
                <line key={first.targetId} className="stem" data-active={first === active} x1={x} x2={x} y1={laneH - row * MARK_SIZE - 2} y2={floorY} />
              ))}
              {plots.map((plot) => <PlotMarks key={plot.tone} plot={plot} width={width} xOfStep={xOfStep} cp={trace.cp} />)}
              {shownX !== undefined && !active && <line className="crosshair" x1={shownX} x2={shownX} y1={laneH + TITLE_H} y2={floorY} />}
              {shownX !== undefined && shownStep !== undefined && plots.map((plot) => {
                const value = plot.series[shownStep];
                return value === null || value === undefined ? null
                  : <circle key={plot.tone} className="dot" data-tone={plot.tone} cx={shownX} cy={plotY(plot)(value)} r={4.5} />;
              })}
              {times.map((atS) => (
                <text key={atS} className="axis-label" x={xFor(atS)} y={height - 6} textAnchor={xFor(atS) > width - 22 ? "end" : "middle"}>{fmtClock(atS)}</text>
              ))}
            </svg>
            <div
              className="reader"
              style={{ left: LEFT, right: RIGHT, top: laneH, height: floorY - laneH }}
              role="slider"
              tabIndex={0}
              aria-label={t("Read the curves over time")}
              aria-valuemin={0}
              aria-valuemax={count - 1}
              aria-valuenow={step ?? 0}
              aria-valuetext={`${fmtClock(trace.startS + (step ?? 0) * trace.stepS)}, ${read(step ?? 0)}`}
              onPointerMove={onMove}
              onPointerLeave={() => setStep(undefined)}
              onFocus={() => setStep((current) => current ?? 0)}
              onBlur={() => setStep(undefined)}
              onKeyDown={onKey}
            />
            {placed.map(({ advice, advice: [first], x, row }) => (
              <button
                key={first.targetId}
                type="button"
                className="advice-mark"
                style={{ left: x, top: laneH - (row + 1) * MARK_SIZE }}
                aria-label={markName(advice)}
                onPointerEnter={() => setActive(first)}
                onPointerLeave={() => setActive(undefined)}
                onFocus={() => setActive(first)}
                onBlur={() => setActive(undefined)}
                onClick={() => openAdvice(first)}
              >
                {advice.length > 1 ? <span className="mark-disc">{advice.length}</span> : <MarkDisc kind={first.kind} />}
              </button>
            ))}
            {shownX !== undefined && shownStep !== undefined && shownS !== undefined && (
              <div
                className="chart-tooltip curves-tooltip"
                data-side={shownX > width / 2 ? "left" : "right"}
                aria-hidden
                style={{ left: shownX, top: laneH + TITLE_H }}
              >
                <p className="text-muted-foreground">{fmtClock(shownS)}{pointed && ` · ${pointed.length > 1 ? several(pointed) : pointed[0].label}`}</p>
                {pointed && (
                  <div className="mb-1.5 font-[540]">
                    {pointed.length > 1 ? pointed.slice(0, LISTED_MAX).map((mark) => <p key={mark.targetId}>{fmtClock(mark.atS)} · {mark.label}</p>) : <p>{pointed[0].text}</p>}
                    {pointed.length > LISTED_MAX && <p>…</p>}
                  </div>
                )}
                {plots.map((plot) => (
                  <p key={plot.tone} className="flex items-center gap-2 whitespace-nowrap">
                    <i className="line-key" data-tone={plot.tone} />
                    <strong>{valueText(plot, shownStep)}</strong>
                    <span className="text-muted-foreground">{plot.name}</span>
                  </p>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      <CurvesTable trace={trace} />
    </section>
  );
}

const plotY = (plot: Plot) => {
  const min = plot.ticks[0] as number;
  const max = plot.ticks[plot.ticks.length - 1] as number;
  return (value: number) => plot.top + plot.height - ((value - min) / (max - min)) * plot.height;
};

function PlotMarks({ plot, width, xOfStep, cp }: { plot: Plot; width: number; xOfStep: (i: number) => number; cp: number }) {
  const yFor = plotY(plot);
  const floorY = plot.top + plot.height;
  const pieces = runs(plot.series).map(({ from, values }) => {
    const points = values.map((value, i) => `${xOfStep(from + i).toFixed(1)},${yFor(value).toFixed(1)}`);
    // A lone reading between two holes is drawn as a dot, by the round ends of a line that goes nowhere.
    const line = `M${points.join(" L")}${points.length === 1 ? " h0.01" : ""}`;
    const area = `M${xOfStep(from).toFixed(1)},${floorY} L${points.join(" L")} L${xOfStep(from + values.length - 1).toFixed(1)},${floorY} Z`;
    return { from, line, area };
  });
  return (
    <g data-tone={plot.tone}>
      <text className="plot-title" x={0} y={plot.top - 10}>{plot.name}<tspan className="axis-label" dx={5}>{plot.unit}</tspan></text>
      {plot.ticks.map((value) => (
        <g key={value}>
          <line className="grid-line" x1={LEFT} x2={width - RIGHT} y1={yFor(value)} y2={yFor(value)} />
          <text className="axis-label" x={LEFT - 8} y={yFor(value) + 4} textAnchor="end">{fmtInt(value)}</text>
        </g>
      ))}
      {plot.tone !== "hr" && pieces.map((piece) => <path key={piece.from} className="area" d={piece.area} />)}
      {plot.tone === "power" && <line className="cp-line" x1={LEFT} x2={width - RIGHT} y1={yFor(cp)} y2={yFor(cp)} />}
      {pieces.map((piece) => <path key={piece.from} className="curve" d={piece.line} />)}
      {plot.tone === "power" && (
        <text className="cp-label" x={width - RIGHT} y={plot.top - 10} textAnchor="end">{t("Critical power")} · {fmtInt(cp)} W</text>
      )}
    </g>
  );
}

function MarkDisc({ kind }: { kind: MarkKind }) {
  const Icon = MARK_ICONS[kind];
  return (
    <span className="mark-disc" data-kind={kind} {...((kind === "go" || kind === "partial" || kind === "no") && { "data-verdict": kind })}>
      <Icon aria-hidden />
    </span>
  );
}

function CurvesTable({ trace }: { trace: RaceTrace }) {
  const hasHr = trace.hr.some((v) => v !== null);
  const cell = (value: number | undefined) => (value === undefined ? t("no reading") : fmtInt(value));
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="-ml-2 mt-1 [&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform">
          {t("Show the figures")}<ChevronDown aria-hidden />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-1">
        <Table aria-label={t("Race figures over time")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("Time")}</TableHead>
              <TableHead scope="col" className="text-right">{t("Avg (W)")}</TableHead>
              {hasHr && <TableHead scope="col" className="text-right">{t("Heart rate (bpm)")}</TableHead>}
              <TableHead scope="col" className="text-right">{t("Lowest reserve (%)")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {traceRows(trace).map((row) => (
              <TableRow key={row.fromS}>
                <TableCell>{t("{from} to {to}", { from: fmtClock(row.fromS), to: fmtClock(row.toS) })}</TableCell>
                <TableCell className="text-right font-[640]">{cell(row.avgPower)}</TableCell>
                {hasHr && <TableCell className="text-right">{cell(row.avgHr)}</TableCell>}
                <TableCell className="text-right">{cell(row.minReserve)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-2 text-sm text-muted-foreground">{t("Each point of the curves covers {n} s. A hole in a curve means no reading.", { n: trace.stepS })}</p>
      </CollapsibleContent>
    </Collapsible>
  );
}
