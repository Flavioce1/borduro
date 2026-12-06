import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/affectui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemGroup, ItemHeader } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { isReplaySource, type RaceJournal } from "../../../shared/api";
import { Metric, PageHeading } from "../components/Shell";
import { fmtClock, fmtDuration, fmtInt, fmtKm } from "../format";
import type { RaceEngine } from "../race/engine";
import { verdictWords } from "./Race";

const dateLabel = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", hourCycle: "h23" });

export function After({ engine, onNew, onJournal, save }: {
  engine: RaceEngine;
  onNew: () => void;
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

  const setBonked = (value: boolean) => {
    engine.bonked = engine.bonked === value ? undefined : value;
    refresh((version) => version + 1);
    save();
  };

  const race = engine.journal();
  return (
    <>
      <PageHeading title="Race review" actions={
        <>
          <Button type="button" variant="outline" onClick={onJournal}>Open history</Button>
          <Button type="button" onClick={onNew}>New race</Button>
        </>
      }>
        <p>{raceLabel(race)}</p>
      </PageHeading>
      <RaceReport race={race} onJudge={judge} onBonked={setBonked} />
    </>
  );
}

export function raceLabel(race: RaceJournal) {
  return `${isReplaySource(race.source) ? "FIT replay" : "Zwift live"} · ${fmtKm(race.raceDistanceM)} km target`;
}

export const raceDate = (race: RaceJournal) => dateLabel.format(new Date(race.date));

export function RaceReport({
  race,
  onJudge,
  onBonked,
}: {
  race: RaceJournal;
  onJudge?: (index: number, value: boolean) => void;
  onBonked?: (value: boolean) => void;
}) {
  const { summary, exchanges } = race;
  const answered = exchanges.filter((exchange) => !exchange.refused);
  const judged = answered.filter((exchange) => exchange.useful !== undefined);
  const useful = judged.filter((exchange) => exchange.useful).length;
  const slowest = answered.reduce<number | undefined>(
    (current, exchange) => exchange.ms === undefined ? current : Math.max(current ?? 0, exchange.ms),
    undefined,
  );
  const { avgPower } = summary;

  return (
    <div className="grid gap-4">
      <Separator />
      <section aria-label="Race measures" className="grid gap-3">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Metric label="Measured time" value={fmtClock(summary.durationS)} />
          <Metric label="Average power" value={avgPower === undefined ? "—" : fmtInt(avgPower)} unit="W" />
          <Metric label="Lowest reserve" value={avgPower === undefined ? "—" : fmtInt(summary.minBalancePercent)} unit="%" />
          <Metric label="Slowest response" value={slowest === undefined ? "—" : (slowest / 1000).toFixed(1)} unit="s" />
        </div>
        {summary.gapS > 0 && (
          <p className="text-sm text-muted-foreground">Power dropped out for {fmtDuration(summary.gapS)}. The reserve was frozen during those gaps.</p>
        )}
        {onBonked ? (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <span className="text-sm text-muted-foreground">Did the coach make you blow up?</span>
            <ButtonGroup aria-label="Did the coach make you blow up?">
              <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={race.bonked === false} onClick={() => onBonked(false)}>No</Button>
              <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={race.bonked === true} onClick={() => onBonked(true)}>Yes</Button>
            </ButtonGroup>
          </div>
        ) : race.bonked !== undefined && (
          <p className="text-sm text-muted-foreground">
            {race.bonked ? "Blow-up reported in this race." : "Well-managed finish (no blow-up)."}
          </p>
        )}
      </section>
      <Separator />
      <section className="min-w-0" aria-labelledby="report-advice">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="section-title" id="report-advice">Coach advice</h2>
          {judged.length > 0 && <p className="text-sm text-muted-foreground">{useful} of {judged.length} rated useful</p>}
        </div>
        {exchanges.length === 0 && <p className="mt-2 text-sm text-muted-foreground">No questions asked during this race.</p>}
        <ItemGroup>
          {exchanges.map((exchange, index) => (
            <Item key={index} role="listitem" className="grid gap-2 rounded-none border-x-0 border-t-0 border-b-border px-0 py-4 wrap-anywhere">
              <ItemHeader className="justify-start gap-3">
                <time dateTime={`PT${exchange.atS}S`} className="text-muted-foreground">{fmtClock(exchange.atS)}</time>
                <ExchangeBadge exchange={exchange} />
              </ItemHeader>
              <p className="text-muted-foreground">“{exchange.question}”</p>
              <p className="exchange-answer text-base">{exchange.text ?? exchange.quickText}</p>
              {exchange.text && exchange.quickText !== exchange.text && (
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180">
                      Show calculation<ChevronDown aria-hidden />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="text-sm text-muted-foreground">{exchange.quickText}</CollapsibleContent>
                </Collapsible>
              )}
              {onJudge && !exchange.refused ? (
                <ButtonGroup aria-label="Was this advice useful?">
                  <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={exchange.useful === true} onClick={() => onJudge(index, true)}>Useful</Button>
                  <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={exchange.useful === false} onClick={() => onJudge(index, false)}>Not useful</Button>
                </ButtonGroup>
              ) : exchange.useful !== undefined && (
                <p className="text-sm text-muted-foreground">{exchange.useful ? "Useful" : "Not useful"}</p>
              )}
            </Item>
          ))}
        </ItemGroup>
      </section>
    </div>
  );
}

const verdictTones = { go: "success", partial: "warning", no: "danger" } as const;

function ExchangeBadge({ exchange }: { exchange: RaceJournal["exchanges"][number] }) {
  if (exchange.refused) return <Badge size="md">Not enough data</Badge>;
  const { verdict } = exchange;
  if (verdict === "go" || verdict === "partial" || verdict === "no") {
    return <Badge size="md" tone={verdictTones[verdict]}>{verdictWords[verdict]}</Badge>;
  }
  return <Badge size="md">Status</Badge>;
}
