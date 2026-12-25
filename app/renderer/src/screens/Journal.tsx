import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { RaceJournal } from "../../../shared/api";
import { t, tn } from "../../../shared/i18n";
import { AnimatedNumber } from "../components/AnimatedNumber";
import { Metric, PageHeading } from "../components/Shell";
import { fmtClock, fmtDecimal, fmtInt } from "../format";
import { useConfirm } from "../lib/confirm";
import { goToScreenStart } from "../lib/screenStart";
import { isVerdict } from "../race/questions";
import { neverMeasured } from "../share/raceImage";
import { RaceReport, raceDate, raceLabel, ratedAdvice } from "./After";
import { alertTitle, verdictWord } from "./Race";

function formatJournalMarkdown(races: RaceJournal[]): string {
  const lines = [`# ${t("Borduro race history")}`, ""];
  for (const r of races) {
    lines.push(`## ${raceDate(r)} · ${raceLabel(r)}`);
    const facts = neverMeasured(r) ? [] : [
      t("Duration: {duration}", { duration: fmtClock(r.summary.durationS) }),
      t("Avg power: {power} W", { power: r.summary.avgPower ?? "—" }),
      t("Min reserve: {percent}%", { percent: r.summary.minBalancePercent }),
    ];
    if (r.bonked !== undefined) facts.push(t("Bonked: {answer}", { answer: r.bonked ? t("Yes") : t("No") }));
    if (facts.length > 0) lines.push(`- ${facts.join(" · ")}`);
    const feedback = (useful: boolean | undefined) => useful === undefined ? "" : ` (${useful ? t("useful") : t("not useful")})`;
    const said = [
      ...r.exchanges.map((ex) => ({
        atS: ex.atS,
        line: `${isVerdict(ex.verdict) ? ` [${verdictWord(ex.verdict)}]` : ""} ${t("“{question}”", { question: ex.question })} → ${ex.text ?? ex.quickText}${feedback(ex.useful)}`,
      })),
      ...(r.alerts ?? []).map((alert) => ({ atS: alert.atS, line: ` [${t("Alert")} · ${alertTitle(alert.rule)}] ${alert.text}${feedback(alert.useful)}` })),
    ].sort((a, b) => a.atS - b.atS);
    for (const { atS, line } of said) lines.push(`  - ${fmtClock(atS)}${line}`);
    lines.push("");
  }
  return lines.join("\n");
}

export function Journal({ version, onNew, onDeleted, focusDate }: {
  version: number;
  onNew: () => void;
  onDeleted?: (date: string) => void;
  /** A race to open straight away (one saved from the start screen, or interrupted). */
  focusDate?: string;
}) {
  const [races, setRaces] = useState<RaceJournal[]>();
  const [selectedDate, setSelectedDate] = useState<string | undefined>(focusDate);
  const deletion = useConfirm(8000);
  const [actionError, setActionError] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    void window.coach.listRaces().then(
      (items) => {
        if (!active) return;
        setRaces(items);
        setError(false);
      },
      () => { if (active) setError(true); },
    );
    return () => { active = false; };
  }, [retry, version]);


  const selected = races?.find((race) => race.date === selectedDate);

  // From the list to a race and back: a new page, although the app stays on the same screen.
  const shownDate = selected?.date;
  const lastShown = useRef(shownDate);
  useEffect(() => {
    if (lastShown.current === shownDate) return;
    lastShown.current = shownDate;
    goToScreenStart();
  }, [shownDate]);

  const updateSelected = (updated: RaceJournal) => {
    setRaces((items) => items?.map((item) => (item.date === updated.date ? updated : item)));
    setActionError("");
    void window.coach.saveRace(updated).catch(() => {
      setActionError(t("Could not save the changes."));
    });
  };

  const judgeSelected = (index: number, value: boolean) => {
    if (!selected) return;
    const exchanges = selected.exchanges.map((ex, i) =>
      i === index ? { ...ex, useful: ex.useful === value ? undefined : value } : ex,
    );
    updateSelected({ ...selected, exchanges });
  };

  const judgeAlertSelected = (index: number, value: boolean) => {
    if (!selected?.alerts) return;
    const alerts = selected.alerts.map((alert, i) =>
      i === index ? { ...alert, useful: alert.useful === value ? undefined : value } : alert,
    );
    updateSelected({ ...selected, alerts });
  };

  const bonkSelected = (value: boolean) => {
    if (!selected) return;
    updateSelected({ ...selected, bonked: selected.bonked === value ? undefined : value });
  };

  const removeSelected = async () => {
    if (!selected) return;
    onDeleted?.(selected.date);
    try {
      await window.coach.deleteRace(selected.date);
      setRaces((items) => items?.filter((item) => item.date !== selected.date));
      setSelectedDate(undefined);
      deletion.disarm();
      setActionError("");
    } catch {
      setActionError(t("Could not delete this race."));
    }
  };

  const exportAll = async () => {
    if (!races?.length) return;
    setExportMessage("");
    try {
      const saved = await window.coach.exportJournal(formatJournalMarkdown(races));
      if (saved) setExportMessage(t("History exported."));
    } catch {
      setExportMessage(t("Could not export the history."));
    }
  };

  if (selected) {
    return (
      <div key={selected.date} className="page-enter">
        <Button type="button" variant="ghost" size="sm" className="mb-3 -ml-2.5" data-sfx="back" onClick={() => {
          setSelectedDate(undefined);
          deletion.disarm();
          setActionError("");
        }}><ArrowLeft aria-hidden />{t("Back to history")}</Button>
        <PageHeading
          title={raceDate(selected)}
          actions={
            deletion.armed ? (
              <Button type="button" variant="destructive" size="sm" onClick={() => deletion.confirm(() => void removeSelected())}>{t("Confirm delete")}</Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={deletion.arm}>{t("Delete")}</Button>
            )
          }
        >
          <p>{raceLabel(selected)}</p>
        </PageHeading>
        {actionError && <Alert variant="destructive" className="mb-4"><AlertDescription>{actionError}</AlertDescription></Alert>}
        <RaceReport race={selected} onJudge={judgeSelected} onJudgeAlert={judgeAlertSelected} onBonked={bonkSelected} />
      </div>
    );
  }

  const evaluated = races ?? [];
  const allAnswered = evaluated.flatMap((r) => r.exchanges.filter((e) => !e.refused));
  const judged = evaluated.flatMap(ratedAdvice).filter((e) => e.useful !== undefined);
  const usefulCount = judged.filter((e) => e.useful).length;
  const slowestMs = allAnswered.reduce<number | undefined>((max, e) => e.ms === undefined ? max : Math.max(max ?? 0, e.ms), undefined);
  const bonkedCount = evaluated.filter((r) => r.bonked === true).length;
  const seconds = (ms: number) => fmtDecimal(ms / 1000);

  return (
    <>
      <PageHeading
        title={t("Race history")}
        actions={
          !!races?.length && (
            <Button type="button" variant="outline" size="sm" onClick={() => void exportAll()}>{t("Export")}</Button>
          )
        }
      >
        {exportMessage && <p role="status">{exportMessage}</p>}
      </PageHeading>
      {error && (
        <Alert variant="destructive">
          <AlertDescription className="gap-2">
            <p>{t("Could not open the local history.")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => {
              setError(false);
              setRetry((attempt) => attempt + 1);
            }}>{t("Retry")}</Button>
          </AlertDescription>
        </Alert>
      )}
      {!error && !races && <p className="text-sm text-muted-foreground" role="status">{t("Loading history…")}</p>}
      {races?.length === 0 && (
        <section className="panel panel-pad rise grid justify-items-start gap-4">
          <div>
            <h2 className="section-title">{t("No races saved yet")}</h2>
            <p className="mt-1 max-w-[52ch] text-muted-foreground">{t("Each race you finish is kept here, on this computer, with the coach's advice and your rating of it.")}</p>
          </div>
          <Button type="button" onClick={onNew}>{t("Prepare a race")}</Button>
        </section>
      )}
      {!!races?.length && (
        <div className="stagger grid gap-5">
          <section aria-label={t("History summary")} className="panel panel-pad">
            <div className="figure-strip" data-columns="4">
              <Metric label={t("Races and rides")} value={`${races.length}`} />
              <Metric
                label={t("Useful tips")}
                value={<AnimatedNumber value={judged.length ? Math.round((usefulCount / judged.length) * 100) : undefined} format={fmtInt} from={0} durationMs={900} />}
                unit={judged.length ? "%" : undefined}
              />
              <Metric
                label={t("Slowest response")}
                value={<AnimatedNumber value={slowestMs} format={seconds} from={0} durationMs={900} />}
                unit={slowestMs === undefined ? undefined : "s"}
              />
              <Metric label={t("Blow-ups")} value={`${bonkedCount}`} />
            </div>
          </section>
          <section className="panel overflow-hidden px-2 py-1 sm:px-3">
            <Table aria-label={t("Saved races")} className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">{t("Race")}</TableHead>
                  <TableHead scope="col" className="w-16 text-right sm:w-24">{t("Duration")}</TableHead>
                  <TableHead scope="col" className="w-20 text-right sm:w-36">{t("Avg (W)")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {races.map((race) => (
                  <TableRow key={race.date}>
                    <TableCell className="whitespace-normal">
                      <Button type="button" variant="link" className="h-auto min-h-8 max-w-full justify-start whitespace-normal p-0 text-left font-[620]" onClick={() => setSelectedDate(race.date)}>
                        <time dateTime={race.date}>{raceDate(race)}</time>
                      </Button>
                      <p className="text-xs text-muted-foreground sm:text-sm">
                        {raceLabel(race)}
                        {race.exchanges.length > 0 ? ` · ${tn(race.exchanges.length, "{n} tip", "{n} tips")}` : ""}
                        {race.alerts?.length ? ` · ${tn(race.alerts.length, "{n} alert", "{n} alerts")}` : ""}
                        {race.bonked === false ? " · OK" : race.bonked === true ? ` · ${t("Bonked")}` : ""}
                      </p>
                    </TableCell>
                    <TableCell className="text-right text-[17px] font-[600] [font-stretch:84%]">{neverMeasured(race) ? "—" : fmtClock(race.summary.durationS)}</TableCell>
                    <TableCell className="text-right text-[17px] font-[600] [font-stretch:84%]">{race.summary.avgPower === undefined ? "—" : fmtInt(race.summary.avgPower)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </section>
        </div>
      )}
    </>
  );
}
