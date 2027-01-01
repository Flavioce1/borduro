import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { isReplaySource, type JournalAlert, type RaceJournal } from "../../../shared/api";
import { canDebrief } from "../../../shared/debrief";
import { locale, t, typeset } from "../../../shared/i18n";
import type { AiMode } from "../../../shared/settings";
import { followUp, type RaceTrace } from "../../../../src/live/trace";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { CoachDebrief } from "../components/CoachDebrief";
import { RaceCurves, type AdviceMark } from "../components/RaceCurves";
import { ShareImage } from "../components/ShareImage";
import { Metric, PageHeading } from "../components/Shell";
import { fmtClock, fmtDecimal, fmtDuration, fmtInt, fmtKm } from "../format";
import type { RaceEngine } from "../race/engine";
import { alertTitle, verdictWord } from "./Race";

export function After({ engine, aiMode, onNew, onDemo, onJournal, save }: {
  engine: RaceEngine;
  /** Who phrases the answers: a model of the rider's own can also comment on the race. */
  aiMode: AiMode;
  onNew: () => void;
  /** Plays the demo again. */
  onDemo: () => void;
  onJournal: () => void;
  save: () => void;
}) {
  const [, refresh] = useState(0);

  const judge = (index: number, value: boolean) => {
    const exchange = engine.exchanges.at(-index - 1);
    if (!exchange) return;
    exchange.useful = exchange.useful === value ? undefined : value;
    refresh((version) => version + 1);
    save();
  };

  const judgeAlert = (index: number, value: boolean) => {
    const alert = engine.alerts[index];
    if (!alert) return;
    alert.useful = alert.useful === value ? undefined : value;
    refresh((version) => version + 1);
    save();
  };

  const setBonked = (value: boolean) => {
    engine.bonked = engine.bonked === value ? undefined : value;
    refresh((version) => version + 1);
    save();
  };

  const race = engine.journal();
  if (engine.isTour) {
    return (
      <>
        <PageHeading title={t("Demo review")} actions={
          <>
            <Button type="button" variant="outline" data-sfx="none" onClick={onDemo}>{t("Play the demo again")}</Button>
            <Button type="button" onClick={onNew}>{t("Leave the demo")}</Button>
          </>
        }>
          <p>{t("A made-up rider in a made-up race. Nothing of it is saved: neither in the history, nor in your profile. After a real race, you rate each piece of advice here.")}</p>
        </PageHeading>
        <RaceReport race={race} madeUp />
      </>
    );
  }
  return (
    <>
      <PageHeading title={race.mode === "ride" ? t("Ride review") : t("Race review")} actions={
        <>
          <Button type="button" variant="outline" onClick={onJournal}>{t("Open history")}</Button>
          <Button type="button" onClick={onNew}>{race.mode === "ride" ? t("New ride") : t("New race")}</Button>
        </>
      }>
        <p>{raceLabel(race)}</p>
      </PageHeading>
      <RaceReport race={race} onJudge={judge} onJudgeAlert={judgeAlert} onBonked={setBonked}>
        {canDebrief(aiMode) && !isReplaySource(race.source) && <CoachDebrief race={race} />}
      </RaceReport>
    </>
  );
}

export function raceLabel(race: RaceJournal) {
  const target = race.mode === "ride" ? t("Ride, no finish line") : t("{km} km target", { km: fmtKm(race.raceDistanceM) });
  const game = race.sensorsOnly ? t("Sensors only") : t("Zwift live");
  return `${isReplaySource(race.source) ? t("Demo") : game} · ${target}${race.interrupted ? ` · ${t("Interrupted")}` : ""}`;
}

export const raceDate = (race: RaceJournal) =>
  new Date(race.date).toLocaleString(locale(), { dateStyle: "long", timeStyle: "short", hourCycle: "h23" });

type Exchange = RaceJournal["exchanges"][number];

/** The answers and the alerts of a race, in the order they were said. */
function timeline(race: RaceJournal) {
  const items = [
    ...race.exchanges.map((exchange, index) => ({ kind: "exchange" as const, atS: exchange.atS, index, exchange })),
    ...(race.alerts ?? []).map((alert, index) => ({ kind: "alert" as const, atS: alert.atS, index, alert })),
  ];
  return items.sort((a, b) => a.atS - b.atS);
}

const adviceId = (item: { kind: "exchange" | "alert"; index: number }) => `advice-${item.kind}-${item.index}`;

/** The advice as marks on the race curves. */
function adviceMarks(items: ReturnType<typeof timeline>): AdviceMark[] {
  return items.map((item) => {
    const place = { targetId: adviceId(item), atS: item.atS };
    if (item.kind === "alert") return { ...place, kind: "alert", label: alertTitle(item.alert), text: typeset(item.alert.text) };
    const { refused, verdict, text, quickText } = item.exchange;
    const said = typeset(text ?? quickText);
    if (refused) return { ...place, kind: "refused", label: t("Not enough data"), text: said };
    if (verdict === "go" || verdict === "partial" || verdict === "no") return { ...place, kind: verdict, label: verdictWord(verdict), text: said };
    return { ...place, kind: "status", label: t("Status"), text: said };
  });
}

/** Everything the rider can rate: the answers (not the refusals) and the alerts. */
export function ratedAdvice(race: RaceJournal): { useful?: boolean }[] {
  return [...race.exchanges.filter((exchange) => !exchange.refused), ...(race.alerts ?? [])];
}

export function RaceReport({
  race,
  onJudge,
  onJudgeAlert,
  onBonked,
  madeUp = false,
  children,
}: {
  race: RaceJournal;
  onJudge?: (index: number, value: boolean) => void;
  /** Rates the alert at this index of race.alerts. */
  onJudgeAlert?: (index: number, value: boolean) => void;
  onBonked?: (value: boolean) => void;
  /** The demo: no image to share, which would pass for a race that was ridden. */
  madeUp?: boolean;
  /** Shown just before the advice. */
  children?: ReactNode;
}) {
  const { summary, exchanges } = race;
  const answered = exchanges.filter((exchange) => !exchange.refused);
  const judged = ratedAdvice(race).filter((item) => item.useful !== undefined);
  const useful = judged.filter((item) => item.useful).length;
  const items = timeline(race);
  const slowest = answered.reduce<number | undefined>(
    (current, exchange) => exchange.ms === undefined ? current : Math.max(current ?? 0, exchange.ms),
    undefined,
  );
  const { avgPower } = summary;

  const seconds = (ms: number) => fmtDecimal(ms / 1000);

  return (
    <div className="stagger grid gap-5">
      <section aria-label={t("Race measures")} className="panel panel-pad grid gap-4">
        <div className="figure-strip" data-columns="4">
          <Metric label={t("Measured time")} value={fmtClock(summary.durationS)} />
          <Metric label={t("Average power")} value={<AnimatedNumber value={avgPower} format={fmtInt} from={0} durationMs={900} />} unit="W" />
          <Metric label={t("Lowest reserve")} value={<AnimatedNumber value={avgPower === undefined ? undefined : summary.minBalancePercent} format={fmtInt} from={100} durationMs={900} />} unit="%" />
          <Metric label={t("Slowest response")} value={<AnimatedNumber value={slowest} format={seconds} from={0} durationMs={900} />} unit="s" />
        </div>
        {race.interrupted && (
          <p className="text-sm text-muted-foreground" data-testid="interrupted-note">
            {race.mode === "ride"
              ? t("Interrupted: Borduro closed before the end of the ride. The summary covers it up to {time}, as last saved.", { time: fmtClock(summary.durationS) })
              : t("Interrupted: Borduro closed before the finish. The summary covers the race up to {time}, as last saved.", { time: fmtClock(summary.durationS) })}
          </p>
        )}
        {summary.gapS > 0 && (
          <p className="text-sm text-muted-foreground">{t("Power dropped out for {duration}. The reserve was frozen during those gaps.", { duration: fmtDuration(summary.gapS) })}</p>
        )}
        {onBonked ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-4">
            <span className="font-[560]">{t("Did the coach make you blow up?")}</span>
            <div role="group" aria-label={t("Did the coach make you blow up?")} className="flex gap-1.5">
              <button type="button" className="chip" aria-pressed={race.bonked === false} onClick={() => onBonked(false)}>{t("No")}</button>
              <button type="button" className="chip" aria-pressed={race.bonked === true} onClick={() => onBonked(true)}>{t("Yes")}</button>
            </div>
          </div>
        ) : race.bonked !== undefined && (
          <p className="border-t pt-4 text-sm text-muted-foreground">
            {race.bonked ? t("Blow-up reported in this race.") : t("Well-managed finish (no blow-up).")}
          </p>
        )}
      </section>

      {race.trace && race.trace.power.length > 1 && <RaceCurves trace={race.trace} marks={adviceMarks(items)} ride={race.mode === "ride"} />}

      {!madeUp && <ShareImage race={race} />}

      {children}

      <section className="panel panel-pad min-w-0" aria-labelledby="report-advice">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="section-title" id="report-advice">{t("Coach advice")}</h2>
          {judged.length > 0 && <p className="text-sm text-muted-foreground">{t("{useful} of {total} rated useful", { useful, total: judged.length })}</p>}
        </div>
        {items.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{race.mode === "ride" ? t("No questions asked during this ride.") : t("No questions asked during this race.")}</p>}
        {items.length > 0 && (
          <ol className="mt-1">
            {items.map((item) => item.kind === "alert" ? (
              <AlertItem key={`alert-${item.index}`} id={adviceId(item)} trace={race.trace} alert={item.alert} onJudge={onJudgeAlert && ((value) => onJudgeAlert(item.index, value))} />
            ) : (
              <ExchangeItem key={`exchange-${item.index}`} id={adviceId(item)} trace={race.trace} exchange={item.exchange} onJudge={onJudge && ((value) => onJudge(item.index, value))} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

/** What the rider did in the two minutes after a piece of advice, to judge whether it was right. */
function FollowUpLine({ trace, atS }: { trace: RaceTrace | undefined; atS: number }) {
  const after = trace && followUp(trace, atS);
  if (!after) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="follow-up">
      {t("Over the next 2 min: {power} W on average, reserve from {from}% to {to}%.", { power: fmtInt(after.avgPower), from: after.reserveFrom, to: after.reserveTo })}
    </p>
  );
}

function ExchangeItem({ id, trace, exchange, onJudge }: { id: string; trace: RaceTrace | undefined; exchange: Exchange; onJudge?: (value: boolean) => void }) {
  return (
    <li className="advice-item" id={id} tabIndex={-1}>
      <div className="flex items-center gap-3">
        <time dateTime={`PT${exchange.atS}S`} className="text-sm font-[560] text-muted-foreground [font-stretch:86%]">{fmtClock(exchange.atS)}</time>
        <ExchangeTag exchange={exchange} />
      </div>
      <p className="text-muted-foreground">{t("“{question}”", { question: typeset(exchange.question) })}</p>
      <p className="max-w-[72ch] text-base">{typeset(exchange.text ?? exchange.quickText)}</p>
      {exchange.text && exchange.quickText !== exchange.text && (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform">
              {t("Show calculation")}<ChevronDown aria-hidden />
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="max-w-[72ch] pt-1 text-sm text-muted-foreground">{typeset(exchange.quickText)}</CollapsibleContent>
        </Collapsible>
      )}
      {!exchange.refused && <FollowUpLine trace={trace} atS={exchange.atS} />}
      {onJudge && !exchange.refused ? <Rating value={exchange.useful} onJudge={onJudge} /> : exchange.useful !== undefined && (
        <p className="text-sm text-muted-foreground">{exchange.useful ? t("Useful") : t("Not useful")}</p>
      )}
    </li>
  );
}

/** Something the coach said without being asked: the rule that spoke, the sentence, and the same rating. */
function AlertItem({ id, trace, alert, onJudge }: { id: string; trace: RaceTrace | undefined; alert: JournalAlert; onJudge?: (value: boolean) => void }) {
  return (
    <li className="advice-item" id={id} tabIndex={-1} data-alert-rule={alert.rule}>
      <div className="flex items-center gap-3">
        <time dateTime={`PT${alert.atS}S`} className="text-sm font-[560] text-muted-foreground [font-stretch:86%]">{fmtClock(alert.atS)}</time>
        <span className="verdict-tag">{t("Alert")}</span>
        <span className="text-sm text-muted-foreground">{alertTitle(alert)}</span>
      </div>
      <p className="max-w-[72ch] text-base">{typeset(alert.text)}</p>
      {!/^(power|hr)-(lost|unread|back)$/.test(alert.rule) && <FollowUpLine trace={trace} atS={alert.atS} />}
      {onJudge ? <Rating value={alert.useful} onJudge={onJudge} /> : alert.useful !== undefined && (
        <p className="text-sm text-muted-foreground">{alert.useful ? t("Useful") : t("Not useful")}</p>
      )}
    </li>
  );
}

function Rating({ value, onJudge }: { value: boolean | undefined; onJudge: (value: boolean) => void }) {
  return (
    <div role="group" aria-label={t("Was this advice useful?")} className="flex gap-1.5">
      <button type="button" className="chip" aria-pressed={value === true} onClick={() => onJudge(true)}>{t("Useful")}</button>
      <button type="button" className="chip" aria-pressed={value === false} onClick={() => onJudge(false)}>{t("Not useful")}</button>
    </div>
  );
}

/** The verdict of an answer, in the color of that verdict. */
function ExchangeTag({ exchange }: { exchange: Exchange }) {
  if (exchange.refused) return <span className="verdict-tag">{t("Not enough data")}</span>;
  const { verdict } = exchange;
  if (verdict === "go" || verdict === "partial" || verdict === "no") {
    return <span className="verdict-tag" data-verdict={verdict}>{verdictWord(verdict)}</span>;
  }
  return <span className="verdict-tag">{t("Status")}</span>;
}
