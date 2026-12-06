import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Separator } from "@/components/ui/separator";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { isReplaySource, type RaceJournal } from "../../../shared/api";
import { Metric, PageHeading } from "../components/Shell";
import { fmtClock, fmtInt, fmtKm } from "../format";
import { RaceReport, raceDate, raceLabel } from "./After";

type Filter = "all" | "live" | "replay";

function formatJournalMarkdown(races: RaceJournal[]): string {
  const lines = ["# Borduro race history", ""];
  for (const r of races) {
    lines.push(`## ${raceDate(r)} — ${raceLabel(r)}`);
    lines.push(
      `- Duration: ${fmtClock(r.summary.durationS)} · Avg power: ${r.summary.avgPower ?? "—"} W · Min reserve: ${r.summary.minBalancePercent}%${
        r.bonked !== undefined ? ` · Bonked: ${r.bonked ? "Yes" : "No"}` : ""
      }`,
    );
    for (const ex of r.exchanges) {
      const verdict = ex.verdict ? ` [${ex.verdict}]` : "";
      const feedback = ex.useful === undefined ? "" : ex.useful ? " (useful)" : " (not useful)";
      lines.push(`  - ${fmtClock(ex.atS)}${verdict} “${ex.question}” → ${ex.text ?? ex.quickText}${feedback}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

export function Journal({ version, onNew, onDeleted }: { version: number; onNew: () => void; onDeleted?: (date: string) => void }) {
  const [races, setRaces] = useState<RaceJournal[]>();
  const [selectedDate, setSelectedDate] = useState<string>();
  const [filter, setFilter] = useState<Filter>("all");
  const [confirmDelete, setConfirmDelete] = useState(false);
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

  useEffect(() => {
    if (!confirmDelete) return;
    const id = setTimeout(() => setConfirmDelete(false), 4000);
    return () => clearTimeout(id);
  }, [confirmDelete]);

  const selected = races?.find((race) => race.date === selectedDate);

  const updateSelected = (updated: RaceJournal) => {
    setRaces((items) => items?.map((item) => (item.date === updated.date ? updated : item)));
    setActionError("");
    void window.coach.saveRace(updated).catch(() => {
      setActionError("Could not save the changes.");
    });
  };

  const judgeSelected = (index: number, value: boolean) => {
    if (!selected) return;
    const exchanges = selected.exchanges.map((ex, i) =>
      i === index ? { ...ex, useful: ex.useful === value ? undefined : value } : ex,
    );
    updateSelected({ ...selected, exchanges });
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
      setConfirmDelete(false);
      setActionError("");
    } catch {
      setActionError("Could not delete this race.");
    }
  };

  const exportAll = async () => {
    if (!races?.length) return;
    setExportMessage("");
    try {
      const saved = await window.coach.exportJournal(formatJournalMarkdown(races));
      if (saved) setExportMessage("History exported.");
    } catch {
      setExportMessage("Could not export the history.");
    }
  };

  if (selected) {
    return (
      <>
        <Button type="button" variant="ghost" className="mb-2 -ml-2" onClick={() => {
          setSelectedDate(undefined);
          setConfirmDelete(false);
          setActionError("");
        }}>← Back to history</Button>
        <PageHeading
          title={raceDate(selected)}
          actions={
            confirmDelete ? (
              <Button type="button" variant="destructive" size="sm" onClick={() => void removeSelected()}>Confirm delete</Button>
            ) : (
              <Button type="button" variant="outline" size="sm" onClick={() => setConfirmDelete(true)}>Delete</Button>
            )
          }
        >
          <p>{raceLabel(selected)}</p>
        </PageHeading>
        {actionError && <Alert variant="destructive" className="mb-4"><AlertDescription>{actionError}</AlertDescription></Alert>}
        <RaceReport race={selected} onJudge={judgeSelected} onBonked={bonkSelected} />
      </>
    );
  }

  const hasLive = !!races?.some((r) => !isReplaySource(r.source));
  const hasReplay = !!races?.some((r) => isReplaySource(r.source));
  const showFilters = hasLive && hasReplay;
  const visible = races?.filter((r) => {
    if (filter === "live") return !isReplaySource(r.source);
    if (filter === "replay") return isReplaySource(r.source);
    return true;
  });

  // Phase 3 criteria summary (over the visible races)
  const evaluated = visible ?? [];
  const allAnswered = evaluated.flatMap((r) => r.exchanges.filter((e) => !e.refused));
  const judged = allAnswered.filter((e) => e.useful !== undefined);
  const usefulCount = judged.filter((e) => e.useful).length;
  const slowestMs = allAnswered.reduce<number | undefined>((max, e) => e.ms === undefined ? max : Math.max(max ?? 0, e.ms), undefined);
  const bonkedCount = evaluated.filter((r) => r.bonked === true).length;

  return (
    <>
      <PageHeading
        title="Race history"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {showFilters && (
              <ToggleGroup
                variant="outline"
                type="single"
                size="sm"
                value={filter}
                onValueChange={(value) => { if (value === "all" || value === "live" || value === "replay") setFilter(value); }}
                aria-label="Filter by mode"
              >
                <ToggleGroupItem value="all">All</ToggleGroupItem>
                <ToggleGroupItem value="live">Zwift live</ToggleGroupItem>
                <ToggleGroupItem value="replay">FIT replay</ToggleGroupItem>
              </ToggleGroup>
            )}
            {!!races?.length && (
              <Button type="button" variant="outline" size="sm" onClick={() => void exportAll()}>Export</Button>
            )}
          </div>
        }
      >
        {exportMessage && <p role="status">{exportMessage}</p>}
      </PageHeading>
      {error && (
        <Alert variant="destructive">
          <AlertDescription className="gap-2">
            <p>Could not open the local history.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => {
              setError(false);
              setRetry((attempt) => attempt + 1);
            }}>Retry</Button>
          </AlertDescription>
        </Alert>
      )}
      {!error && !races && <p className="text-sm text-muted-foreground" role="status">Loading history…</p>}
      {races?.length === 0 && (
        <Empty className="items-start gap-3 p-0 md:p-0">
          <EmptyHeader className="items-start"><EmptyTitle>No races saved yet</EmptyTitle></EmptyHeader>
          <EmptyContent className="w-auto items-start">
            <Button type="button" variant="outline" onClick={onNew}>Prepare a race</Button>
          </EmptyContent>
        </Empty>
      )}
      {!!visible?.length && (
        <div className="grid gap-5">
          <section aria-label="Validation summary" className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Metric label="Races" value={`${visible.length}`} unit="/ 5" />
            <Metric label="Useful tips" value={judged.length ? `${Math.round((usefulCount / judged.length) * 100)}` : "—"} unit={judged.length ? "%" : undefined} />
            <Metric label="Slowest answer" value={slowestMs === undefined ? "—" : (slowestMs / 1000).toFixed(1)} unit={slowestMs === undefined ? undefined : "s"} />
            <Metric label="Bonked" value={`${bonkedCount}`} />
          </section>
          <Separator />
          <Table aria-label="Saved races" className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead scope="col">Race</TableHead>
                <TableHead scope="col" className="w-16 text-right sm:w-24">Duration</TableHead>
                <TableHead scope="col" className="w-20 text-right sm:w-36">Avg (W)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((race) => (
                <TableRow key={race.date}>
                  <TableCell className="whitespace-normal">
                    <Button type="button" variant="link" className="h-auto min-h-8 max-w-full justify-start whitespace-normal p-0 text-left" onClick={() => setSelectedDate(race.date)}>
                      <time dateTime={race.date}>{raceDate(race)}</time>
                    </Button>
                    <p className="text-xs text-muted-foreground sm:text-sm">
                      {raceLabel(race)}
                      {race.exchanges.length > 0 ? ` · ${race.exchanges.length} tip${race.exchanges.length > 1 ? "s" : ""}` : ""}
                      {race.bonked === false ? " · OK" : race.bonked === true ? " · Bonked" : ""}
                    </p>
                  </TableCell>
                  <TableCell className="text-right">{fmtClock(race.summary.durationS)}</TableCell>
                  <TableCell className="text-right">{race.summary.avgPower === undefined ? "—" : fmtInt(race.summary.avgPower)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}

// Keeps fmtKm imported for future changes
void fmtKm;
