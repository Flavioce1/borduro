import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/components/affectui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Item, ItemGroup, ItemHeader } from "@/components/ui/item";
import { Separator } from "@/components/ui/separator";
import type { RaceJournal } from "../../../shared/api";
import { Metric, PageHeading } from "../components/Shell";
import { fmtClock, fmtDuration, fmtInt, fmtKm } from "../format";
import type { RaceEngine } from "../race/engine";
import { verdictWords } from "./Race";

const dateLabel = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short" });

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
      <PageHeading title="Bilan de course" actions={
        <>
          <Button type="button" variant="outline" onClick={onJournal}>Ouvrir le journal</Button>
          <Button type="button" onClick={onNew}>Nouvelle course</Button>
        </>
      }>
        <p>{raceLabel(race)}</p>
      </PageHeading>
      <RaceReport race={race} onJudge={judge} onBonked={setBonked} />
    </>
  );
}

export function raceLabel(race: RaceJournal) {
  return `${race.source.startsWith("rejeu") ? "Rejeu FIT" : "Direct Zwift"} · ${fmtKm(race.raceDistanceM)} km cible`;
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
      <section aria-label="Mesures de la course" className="grid gap-3">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Metric label="Durée mesurée" value={fmtClock(summary.durationS)} />
          <Metric label="Puissance moyenne" value={avgPower === undefined ? "—" : fmtInt(avgPower)} unit="W" />
          <Metric label="Réserve minimale" value={avgPower === undefined ? "—" : fmtInt(summary.minBalancePercent)} unit="%" />
          <Metric label="Réponse la plus lente" value={slowest === undefined ? "—" : (slowest / 1000).toFixed(1).replace(".", ",")} unit="s" />
        </div>
        {summary.gapS > 0 && (
          <p className="text-sm text-muted-foreground">Puissance interrompue pendant {fmtDuration(summary.gapS)}. La réserve a été suspendue pendant ces coupures.</p>
        )}
        {onBonked ? (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <span className="text-sm text-muted-foreground">Le coach t’a-t-il fait cramer ?</span>
            <ButtonGroup aria-label="Le coach t’a-t-il fait cramer ?">
              <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={race.bonked === false} onClick={() => onBonked(false)}>Non</Button>
              <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={race.bonked === true} onClick={() => onBonked(true)}>Oui</Button>
            </ButtonGroup>
          </div>
        ) : race.bonked !== undefined && (
          <p className="text-sm text-muted-foreground">
            {race.bonked ? "Coup de moins bien signalé sur cette course." : "Fin de course bien gérée (aucune crame)."}
          </p>
        )}
      </section>
      <Separator />
      <section className="min-w-0" aria-labelledby="report-advice">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="section-title" id="report-advice">Conseils du coach</h2>
          {judged.length > 0 && <p className="text-sm text-muted-foreground">{useful} sur {judged.length} jugé{judged.length === 1 ? "" : "s"} utile{judged.length === 1 ? "" : "s"}</p>}
        </div>
        {exchanges.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Aucune question posée pendant cette course.</p>}
        <ItemGroup>
          {exchanges.map((exchange, index) => (
            <Item key={index} role="listitem" className="grid gap-2 rounded-none border-x-0 border-t-0 border-b-border px-0 py-4 wrap-anywhere">
              <ItemHeader className="justify-start gap-3">
                <time dateTime={`PT${exchange.atS}S`} className="text-muted-foreground">{fmtClock(exchange.atS)}</time>
                <ExchangeBadge exchange={exchange} />
              </ItemHeader>
              <p className="text-muted-foreground">« {exchange.question} »</p>
              <p className="exchange-answer text-base">{exchange.text ?? exchange.quickText}</p>
              {exchange.text && exchange.quickText !== exchange.text && (
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180">
                      Voir le calcul<ChevronDown aria-hidden />
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="text-sm text-muted-foreground">{exchange.quickText}</CollapsibleContent>
                </Collapsible>
              )}
              {onJudge && !exchange.refused ? (
                <ButtonGroup aria-label="Ce conseil t’a-t-il aidé ?">
                  <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={exchange.useful === true} onClick={() => onJudge(index, true)}>Utile</Button>
                  <Button type="button" variant="outline" size="sm" className="aria-pressed:bg-secondary" aria-pressed={exchange.useful === false} onClick={() => onJudge(index, false)}>Pas utile</Button>
                </ButtonGroup>
              ) : exchange.useful !== undefined && (
                <p className="text-sm text-muted-foreground">{exchange.useful ? "Utile" : "Pas utile"}</p>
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
  if (exchange.refused) return <Badge size="md">Données insuffisantes</Badge>;
  const { verdict } = exchange;
  if (verdict === "go" || verdict === "partial" || verdict === "no") {
    return <Badge size="md" tone={verdictTones[verdict]}>{verdictWords[verdict]}</Badge>;
  }
  return <Badge size="md">Mon état</Badge>;
}
