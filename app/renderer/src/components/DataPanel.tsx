import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldTitle } from "@/components/ui/field";
import type { RestoreMessage } from "../../../shared/api";
import { t, tn } from "../../../shared/i18n";
import { useConfirm } from "../lib/confirm";
import { useMessage } from "../lib/message";

const racesAndRides = (races: number, rides: number) => ({
  races: tn(races, "{n} race", "{n} races"),
  rides: tn(rides, "{n} imported ride", "{n} imported rides"),
});

function restoredText({ races, rides, known }: RestoreMessage & { ok: true }): string {
  const added = t("Backup restored: {races} and {rides} added.", racesAndRides(races, rides));
  return known > 0 ? `${added} ${tn(known, "{n} was already here.", "{n} were already here.")}` : added;
}

/** The rider's data: save it to a file, bring it back, or erase it all. */
export function DataPanel({ unsaved, restored, onRestored }: {
  /** The settings form holds changes that restoring would lose. */
  unsaved: boolean;
  /** The backup just restored: the form was opened again since. */
  restored?: RestoreMessage;
  onRestored: (result: RestoreMessage & { ok: true }) => void;
}) {
  const [busy, setBusy] = useState<"backup" | "restore" | "erase">();
  const [result, setResult] = useMessage<{ ok: boolean; text: string }>(
    restored?.ok ? { ok: true, text: restoredText(restored) } : undefined,
  );
  const status = useRef<HTMLParagraphElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const erasure = useConfirm();

  // The button that restored the backup went with the former form: the keyboard and the screen reader go to its result.
  useEffect(() => {
    if (restored) status.current?.focus();
  }, []);
  useEffect(() => {
    if (erasure.armed) cancel.current?.focus();
  }, [erasure.armed]);

  const run = async (action: "backup" | "restore" | "erase", work: () => Promise<{ ok: boolean; text: string } | undefined>, failure: string) => {
    setBusy(action);
    setResult();
    try {
      setResult(await work());
    } catch {
      setResult({ ok: false, text: failure });
    } finally {
      setBusy(undefined);
    }
  };

  const backup = () => run("backup", async () => {
    const saved = await window.coach.backupData();
    if (!saved) return undefined;
    return saved.ok
      ? { ok: true, text: t("Backup saved with {races} and {rides}: {file}", { ...racesAndRides(saved.races, saved.rides), file: saved.file }) }
      : { ok: false, text: saved.message };
  }, t("Could not save the backup."));

  const restore = () => run("restore", async () => {
    const answer = await window.coach.restoreData();
    if (!answer) return undefined;
    if (!answer.ok) return { ok: false, text: answer.message };
    onRestored(answer);
    return undefined;
  }, t("Could not restore the backup."));

  const erase = () => run("erase", async () => {
    await window.coach.eraseData();
    return { ok: true, text: t("Borduro is restarting to erase your data.") };
  }, t("Could not erase your data. Try again."));

  return (
    <section className="panel panel-pad" aria-labelledby="data-settings" data-testid="rider-data">
      <h2 className="section-title mb-4" id="data-settings">{t("Your data")}</h2>
      <FieldGroup className="field-rows gap-0">
        <Field orientation="horizontal" className="items-center gap-2">
          <FieldContent className="min-w-0">
            <FieldTitle>{t("Save a backup")}</FieldTitle>
            <FieldDescription>{t("One file with your race history, imported rides, sensors and preferences. API keys, tokens, coach addresses and Strava are left out. The file is not encrypted: keep it somewhere private.")}</FieldDescription>
          </FieldContent>
          <Button type="button" variant="outline" disabled={busy !== undefined} onClick={() => void backup()}>{t("Save backup")}</Button>
        </Field>
        <Field orientation="horizontal" className="items-center gap-2">
          <FieldContent className="min-w-0">
            <FieldTitle>{t("Restore a backup")}</FieldTitle>
            <FieldDescription>{unsaved ? t("Save your changes above first.") : t("Adds the races and rides missing here and takes the preferences of the backup. Nothing is deleted.")}</FieldDescription>
          </FieldContent>
          <Button type="button" variant="outline" disabled={busy !== undefined || unsaved} onClick={() => void restore()}>{t("Choose file")}</Button>
        </Field>
        <Field orientation="horizontal" className="items-center gap-2">
          <FieldContent className="min-w-0">
            <FieldTitle>{t("Erase all my data")}</FieldTitle>
            <FieldDescription>{t("Borduro starts again as on the first day.")}</FieldDescription>
          </FieldContent>
          {!erasure.armed && <Button type="button" variant="outline" disabled={busy !== undefined} onClick={erasure.arm}>{t("Erase…")}</Button>}
        </Field>
      </FieldGroup>
      {erasure.armed && (
        <Alert variant="destructive" className="mt-3">
          <AlertDescription className="gap-2">
            <p>{t("This erases your race history, imported rides, settings, API keys, Strava connection, sensor logs and test pictures from this computer. It cannot be undone.")}</p>
            <p>{t("Your Zwift, Rouvy and MyWhoosh files are not touched, nor are the backups you saved. Downloaded voices stay.")}</p>
            <div className="flex flex-wrap gap-2">
              <Button ref={cancel} type="button" variant="outline" size="sm" disabled={busy !== undefined} onClick={erasure.disarm}>{t("Keep my data")}</Button>
              <Button type="button" variant="destructive" size="sm" disabled={busy !== undefined} onClick={() => erasure.confirm(() => void erase())}>
                {busy === "erase" ? t("Erasing…") : t("Erase everything")}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {result && (
        <p ref={status} tabIndex={-1} role={result.ok ? "status" : "alert"} className={`mt-3 text-sm wrap-anywhere ${result.ok ? "" : "text-destructive"}`}>{result.text}</p>
      )}
    </section>
  );
}
