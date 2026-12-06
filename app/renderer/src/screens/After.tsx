import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/affectui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemGroup, ItemHeader } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import { isReplaySource, type RaceJournal } from "../../../shared/api";
import { locale, t } from "../../../shared/i18n";
import { Metric, PageHeading } from "../components/Shell";
import { fmtClock, fmtDecimal, fmtDuration, fmtInt, fmtKm } from "../format";
import type { RaceEngine } from "../race/engine";
import { verdictWord } from "./Race";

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
      <PageHeading title={t("Race review")} actions={
        <>
          <Button type="button" variant="outline" onClick={onJournal}>{t("Open history")}</Button>
          <Button type="button" onClick={onNew}>{t("New race")}</Button>
        </>
      }>
        <p>{raceLabel(race)}</p>
      </PageHeading>
      <RaceReport race={race} onJudge={judge} onBonked={setBonked} />
    </>
  );
}

export function raceLabel(race: RaceJournal) {
  return `${isReplaySource(race.source) ? t("FIT replay") : t("Zwift live")} · ${t("{km} km target", { km: fmtKm(race.raceDistanceM) })}`;
}

export const raceDate = (race: RaceJournal) =>
  new Date(race.date).toLocaleString(locale(), { dateStyle: "long", timeStyle: "short", hourCycle: "h23" });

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
      <section aria-label={t("Race measures")} className="grid gap-3">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Metric label={t("Measured time")} value={fmtClock(summary.durationS)} />
          <Metric label={t("Average power")} value={avgPower === undefined ? "—" : fmtInt(avgPower)} unit="W" />
          <Metric label={t("Lowest reserve")} value={avgPower === undefined ? "—" : fmtInt(summary.minBalancePercent)} unit="%" />
          <Metric label={t("Slowest response")} value={slowest === undefined ? "—" : fmtDecimal(slowest / 1000)} unit="s" />
        </div>
        {summary.gapS > 0 && (
          <p className="text-sm text-muted-foreground">{t("Power dropped out for {duration}. The reserve was frozen during those gaps.", { duration: fmtDuration(summary.gapS) })}</p>
        )}
        {onBonked ? (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <span className="text-sm text-muted-foreground">{t("Did the coach make you blow up?")}</span>
            <ButtonGroup aria-label={t("Did the coach make you blow up?")}>
              <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={race.bonked === false} onClick={() => onBonked(false)}>{t("No")}</Button>
              <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={race.bonked === true} onClick={() => onBonked(true)}>{t("Yes")}</Button>
            </ButtonGroup>
          </div>
        ) : race.bonked !== undefined && (
          <p className="text-sm text-muted-foreground">
            {race.bonked ? t("Blow-up reported in this race.") : t("Well-managed finish (no blow-up).")}
          </p>
        )}
      </section>
      <Separator />
      <section className="min-w-0" aria-labelledby="report-advice">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="section-title" id="report-advice">{t("Coach advice")}</h2>
          {judged.length > 0 && <p className="text-sm text-muted-foreground">{t("{useful} of {total} rated useful", { useful, total: judged.length })}</p>}
        </div>
        {exchanges.length === 0 && <p className="mt-2 text-sm text-muted-foreground">{t("No questions asked during this race.")}</p>}
        <ItemGroup>
          {exchanges.map((exchange, index) => (
            <Item key={index} role="listitem" className="grid gap-2 rounded-none border-x-0 border-t-0 border-b-border px-0 py-4 wrap-anywhere">
              <ItemHeader className="justify-start gap-3">
                <time dateTime={`PT${exchange.atS}S`} className="text-muted-foreground">{fmtClock(exchange.atS)}</time>
                <ExchangeBadge exchange={exchange} />
              </ItemHeader>
              <p className="text-muted-foreground">{t("“{question}”", { question: exchange.question })}</p>
              <p className="exchange-answer text-base">{exchange.text ?? exchange.quickText}</p>
              {exchange.text && exchange.quickText !== exchange.text && (
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180">
                      {t("Show calculation")}<ChevronDown aria-hidden />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="text-sm text-muted-foreground">{exchange.quickText}</CollapsibleContent>
                </Collapsible>
              )}
              {onJudge && !exchange.refused ? (
                <ButtonGroup aria-label={t("Was this advice useful?")}>
                  <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={exchange.useful === true} onClick={() => onJudge(index, true)}>{t("Useful")}</Button>
                  <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={exchange.useful === false} onClick={() => onJudge(index, false)}>{t("Not useful")}</Button>
                </ButtonGroup>
              ) : exchange.useful !== undefined && (
                <p className="text-sm text-muted-foreground">{exchange.useful ? t("Useful") : t("Not useful")}</p>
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
  if (exchange.refused) return <Badge size="md">{t("Not enough data")}</Badge>;
  const { verdict } = exchange;
  if (verdict === "go" || verdict === "partial" || verdict === "no") {
    return <Badge size="md" tone={verdictTones[verdict]}>{verdictWord(verdict)}</Badge>;
  }
  return <Badge size="md">{t("Status")}</Badge>;
}
