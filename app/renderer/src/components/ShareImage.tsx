import { Copy, Download, ImageIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import type { RaceJournal } from "../../../shared/api";
import { t } from "../../../shared/i18n";
import { drawRaceImage, IMAGE_HEIGHT, IMAGE_WIDTH, pngOf } from "../share/drawRaceImage";
import { averageHr, describeImage, fmtWeight, imageName, NOTHING_PERSONAL, raceImage, type RaceImage, type ShareOptions } from "../share/raceImage";

/** Makes an image of the race to save or copy. Nothing is drawn until the rider asks for it. */
export function ShareImage({ race }: { race: RaceJournal }) {
  const [open, setOpen] = useState(false);
  // The courses of Rouvy and MyWhoosh are not known, still less that of a game that was not seen. A power that was never
  // read has no curve.
  const holds = race.game || race.sensorsOnly
    ? raceImage(race, NOTHING_PERSONAL).power
      ? t("A picture with the figures and the power curve. It is made on this computer and nothing is sent.")
      : t("A picture with the figures. It is made on this computer and nothing is sent.")
    : race.mode === "ride"
      ? t("A picture of this ride with its course, figures and power curve. It is made on this computer and nothing is sent.")
      : t("A picture of this race with its course, figures and power curve. It is made on this computer and nothing is sent.");
  return (
    <section className="panel panel-pad grid min-w-0 gap-4" aria-labelledby="report-image" data-testid="share-image">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 className="section-title" id="report-image">{t("Image to share")}</h2>
          <p className="mt-1 max-w-[62ch] text-sm text-muted-foreground">{holds}</p>
        </div>
        {!open && <Button type="button" variant="outline" onClick={() => setOpen(true)}><ImageIcon aria-hidden />{t("Create the image")}</Button>}
      </div>
      {open && <ImageMaker race={race} />}
    </section>
  );
}

function ImageMaker({ race }: { race: RaceJournal }) {
  const [options, setOptions] = useState<ShareOptions>(NOTHING_PERSONAL);
  const [weightKg, setWeightKg] = useState<number>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    let active = true;
    void window.coach.getSettings().then((settings) => { if (active) setWeightKg(settings.weightKg); }, () => undefined);
    return () => { active = false; };
  }, []);

  const image = raceImage(race, options, weightKg);
  // The journal is rebuilt at each render of the review: only a change in what the image says draws it again.
  const content = JSON.stringify(image);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    // One after the other: an older drawing that waited for the font must not land on a newer one.
    drawing.current = drawing.current.catch(() => undefined).then(() => drawRaceImage(target, JSON.parse(content) as RaceImage));
    drawing.current.catch(() => setMessage(t("Could not draw the image.")));
  }, [content]);

  const set = (key: keyof ShareOptions) => (on: boolean) => {
    setMessage("");
    setOptions((current) => ({ ...current, [key]: on }));
  };

  const deliver = async (send: (png: Uint8Array) => Promise<string>, failure: string) => {
    if (!canvas.current || busy) return;
    setBusy(true);
    setMessage("");
    try {
      await drawing.current;
      setMessage(await send(await pngOf(canvas.current)));
    } catch {
      setMessage(failure);
    } finally {
      setBusy(false);
    }
  };
  const save = () => deliver(async (png) => ((await window.coach.saveImage(png, imageName(race))) ? t("Image saved.") : ""), t("Could not save the image."));
  const copy = () => deliver(async (png) => {
    await window.coach.copyImage(png);
    return t("Image copied. Paste it wherever you like.");
  }, t("Could not copy the image."));

  const noWeight = weightKg ? undefined : t("Enter your weight in Settings to show it.");
  const noHr = averageHr(race.trace) === undefined
    ? race.mode === "ride" ? t("No heart rate was recorded in this ride.") : t("No heart rate was recorded in this race.")
    : undefined;
  const noPower = race.summary.avgPower === undefined ? t("No average power was recorded.") : undefined;

  return (
    <div className="share-maker">
      {/* The image is the same in both themes, on the dark tokens of the stage. */}
      <div data-theme="dark" className="share-preview">
        <canvas ref={canvas} width={IMAGE_WIDTH} height={IMAGE_HEIGHT} role="img" aria-label={describeImage(image)} />
      </div>
      <div className="grid min-w-0 content-start gap-5">
        <div role="group" aria-label={t("Show on the image")} className="grid gap-4">
          <h3 className="font-[620]">{t("Show on the image")}</h3>
          <Option label={t("Average heart rate")} missing={noHr} checked={options.heartRate} onChange={set("heartRate")} />
          <Option
            label={t("Watts per kilo")}
            hint={t("Next to the average power, this gives your weight away.")}
            missing={noPower ?? noWeight}
            checked={options.wattsPerKg}
            onChange={set("wattsPerKg")}
          />
          <Option
            label={t("Weight")}
            hint={weightKg ? t("{kg} kg, the weight set in Settings today.", { kg: fmtWeight(weightKg) }) : undefined}
            missing={noWeight}
            checked={options.weight}
            onChange={set("weight")}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} onClick={() => void save()}><Download aria-hidden />{t("Save the image")}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void copy()}><Copy aria-hidden />{t("Copy the image")}</Button>
        </div>
        <p role="status" className="min-h-5 text-sm text-muted-foreground">{message}</p>
      </div>
    </div>
  );
}

/** A personal figure, off until the rider turns it on; `missing` says why it cannot be shown. */
function Option({ label, hint, missing, checked, onChange }: {
  label: string;
  hint?: string | undefined;
  missing: string | undefined;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  const description = missing ?? hint;
  return (
    <Field orientation="horizontal" className="items-center justify-between gap-3">
      <FieldContent className="min-w-0">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {description && <FieldDescription id={`${id}-hint`}>{description}</FieldDescription>}
      </FieldContent>
      <Switch id={id} checked={checked && !missing} disabled={missing !== undefined} onCheckedChange={onChange} aria-describedby={description ? `${id}-hint` : undefined} />
    </Field>
  );
}
