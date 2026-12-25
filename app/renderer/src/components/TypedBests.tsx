import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { fitCriticalPower } from "../../../../src/engine/criticalPower";
import type { AthleteProfile } from "../../../../src/types";
import { locale, t } from "../../../shared/i18n";
import { LIMITS, readBests, type TypedBests } from "../../../shared/settings";
import { fmtDecimal, fmtInt, parsePositive } from "../format";
import { ProfileDoubtNote } from "./ProfileDoubtNote";

export const fmtTypedDay = (ms: number) => new Date(ms).toLocaleDateString(locale(), { dateStyle: "long" });

/** The two powers being typed, dated by the last key pressed. Both left empty is fine: the rides then speak alone. */
export function useTypedBests(saved: TypedBests | undefined) {
  const savedAtMs = saved?.typedAtMs ?? 0;
  const [typing, setTyping] = useState({
    best5min: String(saved?.best5min ?? ""),
    best20min: String(saved?.best20min ?? ""),
    atMs: savedAtMs,
  });
  const filled = [typing.best5min, typing.best20min].filter((text) => text.trim() !== "").length;
  const read = readBests(parsePositive(typing.best5min), parsePositive(typing.best20min));
  const untouched = typing.atMs === savedAtMs;
  return {
    best5min: typing.best5min,
    best20min: typing.best20min,
    type: (which: keyof AthleteProfile, text: string) => setTyping((current) => ({ ...current, [which]: text, atMs: Date.now() })),
    /** What to save. Saving something else in the same form does not change the day they were typed. */
    value: untouched ? saved : "bests" in read ? { ...read.bests, typedAtMs: typing.atMs } : undefined,
    problem: filled === 0 || "bests" in read ? undefined : filled === 1 ? "missing" as const : read.problem,
  };
}

/** Best 5 and 20-minute powers, for a rider without the rides that show them. */
export function TypedBestsField({ id, typed, safety, checked }: {
  id: string;
  typed: ReturnType<typeof useTypedBests>;
  /** The safety margin the profile is computed with. */
  safety: number;
  /** Shows what is wrong with the values. */
  checked: boolean;
}) {
  const { value, problem } = typed;
  const invalid = checked && problem !== undefined;
  const model = value && fitCriticalPower({ best5min: value.best5min * safety, best20min: value.best20min * safety });
  const input = (which: keyof AthleteProfile, label: string) => (
    <div className="grid gap-1.5">
      <FieldLabel htmlFor={`${id}-${which}`}>{label}</FieldLabel>
      <InputGroup className="max-w-28">
        <InputGroupInput id={`${id}-${which}`} inputMode="numeric" aria-describedby={`${id}-${invalid ? "error" : "help"}`} aria-invalid={invalid} value={typed[which]} onChange={(event) => typed.type(which, event.target.value)} />
        <InputGroupAddon align="inline-end"><InputGroupText>W</InputGroupText></InputGroupAddon>
      </InputGroup>
    </div>
  );
  return (
    <Field data-invalid={invalid} aria-labelledby={`${id}-title`} className="gap-2">
      <FieldTitle id={`${id}-title`}>{t("Best powers (optional)")}</FieldTitle>
      <FieldDescription id={`${id}-help`}>{t("To start without any ride: your best average power over 5 and over 20 minutes.")}</FieldDescription>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {input("best5min", t("Best 5 minutes"))}
        {input("best20min", t("Best 20 minutes"))}
      </div>
      {invalid && (
        <FieldError id={`${id}-error`}>
          {problem === "missing" ? t("Enter both powers, or leave both empty.")
            : problem === "range" ? t("Enter powers between {min} and {max} W.", LIMITS.typedBestW)
            : t("Your best 5 minutes must be higher than your best 20, and less than twice as much.")}
        </FieldError>
      )}
      {model && (
        <>
          <p className="text-[13px]">{t("With your safety margin: critical power {cp} W, W′ reserve {reserve} kJ.", { cp: fmtInt(model.cp), reserve: fmtDecimal(model.wPrime / 1000) })}</p>
          <ProfileDoubtNote model={model} />
          <FieldDescription>{t("Typed on {date}, they count like a ride of that day: past your profile period, your newer rides take over.", { date: fmtTypedDay(value.typedAtMs) })}</FieldDescription>
        </>
      )}
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform">
            {t("Where to find them?")}<ChevronDown aria-hidden />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="mt-1 grid gap-1 text-[13px] text-muted-foreground">
          <p>{t("If Strava, Garmin Connect or Zwift shows you a power curve, read it at 5 and at 20 minutes.")}</p>
          <p>{t("You do not know them? Ride 5 minutes flat out, then 20 minutes flat out on another day or after a real rest. Type the average power of each, or import the .fit files.")}</p>
        </CollapsibleContent>
      </Collapsible>
    </Field>
  );
}
