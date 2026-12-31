import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Spinner } from "@/components/affectui/spinner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ProfileMessage, SetupStatus, StravaStatusMessage, WhisperStatusMessage } from "../../../shared/api";
import { isLanguage, LANGUAGES, t, tn } from "../../../shared/i18n";
import type { Settings } from "../../../shared/settings";
import { SensorPanel, useSavedDevices } from "../components/Sensors";
import { PageHeading, StravaMark, ZwiftMark } from "../components/Shell";
import { TrainerHero } from "../components/TrainerHero";
import { AddressField, validAddress } from "../components/AddressField";
import { aiAddressValid, aiFieldsOf, CoachAiPanel, type AiFields } from "../components/CoachAiPanel";
import { StravaPanel } from "../components/StravaPanel";
import { TypedBestsField, useTypedBests } from "../components/TypedBests";
import { VoicePicker } from "../components/VoicePicker";
import { DEFAULT_NEURAL_VOICE, modelMB, neuralVoice, statusFor, voiceForLanguage } from "../../../shared/neuralVoice";
import { useNeuralVoiceStatus } from "../race/neuralVoiceState";
import { useWhisperStatus, VoiceInputPanel } from "../components/VoiceInputPanel";
import { fmtDecimal, fmtField, fmtInt, parsePositive } from "../format";
import { importFailed, importNotice } from "../lib/importNotice";
import { playSfx } from "../sfx/sfx";

type StepId = "language" | "zwift" | "profile" | "strava" | "sensors" | "coach" | "voice" | "race" | "summary";
const STEPS: readonly StepId[] = ["language", "zwift", "profile", "strava", "sensors", "coach", "voice", "race", "summary"];

const stepTitle = (step: StepId): string =>
  ({
    language: t("Language"),
    zwift: t("Zwift rides"),
    profile: t("Your profile"),
    strava: t("Strava"),
    sensors: t("Sensors"),
    coach: t("Coach AI"),
    voice: t("Voice"),
    race: t("During the race"),
    summary: t("Summary"),
  })[step];

/** Saves the fields of a step before moving on; false keeps the rider on the step (invalid value). */
type Saver = () => Promise<boolean>;

interface StepProps {
  settings: Settings;
  save: (patch: Partial<Settings>) => Promise<Settings>;
  /** Saves a choice that applies at once. A failure is shown under the step. */
  change: (patch: Partial<Settings>) => void;
  onSaver: (saver: Saver | undefined) => void;
}

/**
 * First-launch setup, one topic per step. Every step saves as it goes, so leaving halfway keeps what was set;
 * "Run setup again" in Settings reopens it with the current values.
 */
export function SetupWizard({
  settings,
  onSettings,
  onDone,
  onDemo,
}: {
  settings: Settings;
  /** Called after each save, so a new language applies at once. */
  onSettings: (settings: Settings) => void;
  onDone: (settings: Settings) => void;
  /** Tries the coach on a made-up race, without a home trainer. */
  onDemo: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const [status, setStatus] = useState<SetupStatus>();
  const [strava, setStrava] = useState<StravaStatusMessage>();
  const [profile, setProfile] = useState<ProfileMessage>();
  const [serverOk, setServerOk] = useState<boolean>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saver = useRef<Saver | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const step = STEPS[index] as StepId;

  const refreshStatus = async () => {
    try {
      setStatus(await window.coach.setupStatus());
    } catch {
      setError(t("Could not check the rides folder."));
    }
  };
  useEffect(() => {
    void refreshStatus();
    void window.coach.stravaStatus().then(setStrava, () => undefined);
  }, []);
  useEffect(() => {
    heading.current?.focus();
  }, [index]);

  const save = async (patch: Partial<Settings>) => {
    try {
      const updated = await window.coach.setSettings(patch);
      onSettings(updated);
      setError("");
      return updated;
    } catch (e) {
      setError(t("Could not save settings."));
      throw e;
    }
  };

  const change = (patch: Partial<Settings>) => void save(patch).catch(() => undefined);

  const go = async (next: number) => {
    const target = Math.max(0, Math.min(STEPS.length - 1, next));
    if (target === index) return;
    setError("");
    if (saver.current) {
      const back = target < index;
      setBusy(true);
      try {
        // Going back keeps what was typed too, but a wrong value or a failed save does not hold the rider there.
        if (!(await saver.current()) && !back) return;
      } catch {
        setError(t("Could not save settings."));
        if (!back) return;
      } finally {
        setBusy(false);
      }
    }
    saver.current = undefined;
    setDirection(target > index ? "forward" : "back");
    playSfx(target > index ? "next" : "back");
    setIndex(target);
  };

  // The number of rides says nothing of what they hold: only the profile computed from them tells if they are enough.
  useEffect(() => {
    if (step !== "zwift" && step !== "summary") return;
    let left = false;
    void window.coach.getProfile().then((loaded) => { if (!left) setProfile(loaded); }, () => undefined);
    return () => {
      left = true;
      setProfile(undefined);
    };
  }, [step, status]);
  const hasSource = (status?.rides ?? 0) > 0 || (strava?.ridesWithPower ?? 0) > 0 || settings.typedBests !== undefined;
  const lacking = hasSource && profile?.ok === false ? profile.error : undefined;
  const canFinish = hasSource && !lacking;
  const finish = async () => {
    setBusy(true);
    setError("");
    try {
      const updated = await window.coach.setSettings({ setupDone: true });
      playSfx("confirm");
      onDone(updated);
    } catch {
      setError(t("Could not finish setup."));
    } finally {
      setBusy(false);
    }
  };

  const voice = useWhisperStatus();
  const whisper = voice.status;

  const props: StepProps = { settings, save, change, onSaver: (fn) => (saver.current = fn) };
  return (
    <div className="page-enter">
      <PageHeading
        title={t("First-time setup")}
        // On the first step only: coming back from the demo starts the setup again.
        actions={index === 0 && <Button type="button" variant="outline" data-sfx="none" onClick={onDemo}>{t("Try a demo")}</Button>}
      >
        <p>{t("A few steps to set up Borduro. Everything can be changed later in Settings.")}</p>
      </PageHeading>
      <div className="setup-grid">
        <aside className="stage setup-stage">
          <TrainerHero />
          <nav aria-label={t("Setup steps")}>
            <ol className="step-list">
              {STEPS.map((id, i) => (
                <li key={id}>
                  <button
                    type="button"
                    className="step-item"
                    data-sfx="none"
                    data-done={i < index}
                    aria-current={i === index ? "step" : undefined}
                    onClick={() => void go(i)}
                  >
                    <span className="step-mark">{i < index ? <Check className="size-3" aria-hidden /> : i + 1}</span>
                    {stepTitle(id)}{i < index && <span className="sr-only">, {t("done")}</span>}
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        </aside>
        <section aria-labelledby="setup-step-title" className="panel panel-pad grid min-w-0 content-start gap-5">
          <div className="grid gap-3">
            <div className="step-blades" aria-hidden>
              {STEPS.map((id, i) => <i key={id} data-on={i <= index} />)}
            </div>
            <div className="grid gap-0.5">
              <p className="text-[13px] font-[540] text-muted-foreground">{t("Step {n} of {total}", { n: index + 1, total: STEPS.length })}</p>
              <h2 id="setup-step-title" ref={heading} tabIndex={-1} className="page-title text-[26px] outline-none">{stepTitle(step)}</h2>
            </div>
          </div>

          <div key={step} className="setup-step" data-direction={direction}>
            {step === "language" && <LanguageStep {...props} />}
            {step === "zwift" && <ZwiftStep status={status} lacking={lacking} onRefresh={refreshStatus} />}
            {step === "profile" && <ProfileStep {...props} />}
            {step === "strava" && (
              <StravaStep status={strava} onChange={setStrava} weightKg={settings.weightKg} onUseWeight={(kg) => change({ weightKg: kg })} />
            )}
            {step === "sensors" && <SensorsStep />}
            {step === "coach" && <CoachStep {...props} onTested={setServerOk} />}
            {step === "voice" && <VoiceStep {...props} voice={voice} />}
            {step === "race" && <RaceStep {...props} />}
            {step === "summary" && (
              <SummaryStep settings={settings} status={status} strava={strava} serverOk={serverOk} whisper={whisper} onEdit={(id) => void go(STEPS.indexOf(id))} />
            )}
          </div>

          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          {step === "summary" && !canFinish && (
            <p className="text-sm text-muted-foreground" role="status">{lacking} {t("To build your profile, add Zwift rides, import .fit files, connect Strava, or type your best 5 and 20-minute powers in the step “Your profile”.")}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t pt-4">
            {index > 0 && (
              <Button type="button" variant="ghost" data-sfx="none" onClick={() => void go(index - 1)} disabled={busy}>{t("Back")}</Button>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {step === "summary" ? (
                <Button type="button" size="lg" data-sfx="none" onClick={() => void finish()} disabled={!canFinish || busy}>
                  {busy && <Spinner />}{t("Build my profile")}
                </Button>
              ) : (
                <Button type="button" size="lg" data-sfx="none" onClick={() => void go(index + 1)} disabled={busy}>
                  {busy && <Spinner />}{t("Continue")}
                </Button>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="max-w-[64ch] text-sm text-muted-foreground">{children}</p>;
}

function LanguageStep({ settings, change }: StepProps) {
  return (
    <FieldGroup className="gap-3">
      <Hint>{t("The language of the screens, of the coach's answers and of voice questions.")}</Hint>
      <ToggleGroup
        variant="outline"
        type="single"
        value={settings.language}
        onValueChange={(value) => { if (isLanguage(value)) change({ language: value }); }}
        aria-label={t("Language")}
        className="w-fit"
      >
        {LANGUAGES.map(({ code, label }) => (
          <ToggleGroupItem key={code} value={code} lang={code}>{label}</ToggleGroupItem>
        ))}
      </ToggleGroup>
    </FieldGroup>
  );
}

function ZwiftStep({ status, lacking, onRefresh }: {
  status?: SetupStatus;
  /** What these rides lack for a profile. */
  lacking?: string;
  onRefresh: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const chooseFolder = async () => {
    try {
      const folder = await window.coach.chooseFolder();
      if (!folder) return;
      setNotice("");
      await window.coach.setSettings({ activitiesDir: folder });
      await onRefresh();
      setError("");
    } catch {
      setError(t("Could not change the rides folder."));
    }
  };
  const importFits = async () => {
    try {
      const result = await window.coach.importFitFiles();
      if (result.imported.length > 0) await onRefresh();
      setNotice(importNotice(result));
      setError(importFailed(result) ? t("Could not import these .fit files.") : "");
    } catch {
      setNotice("");
      setError(t("Could not import these .fit files."));
    }
  };
  const found = (status?.rides ?? 0) > 0;
  return (
    <div className="grid gap-3">
      <Hint>{t("Borduro builds your power profile from the rides Zwift saves on this computer. The folder is found automatically when Zwift is installed in the usual place.")}</Hint>
      <p role="status" className="flex items-center gap-2 text-[19px] font-[660] [font-stretch:104%]">
        <ZwiftMark />
        {!status ? t("Looking for the folder…")
          : found ? tn(status.rides, "{n} FIT ride", "{n} FIT rides")
          : !status.exists ? t("No Zwift folder found")
          : t("No FIT rides found")}
      </p>
      {/* Imported files are not in the game's folder, and a rider without a game has none. */}
      {status && (status.exists || !found) && <p className="text-sm text-muted-foreground wrap-anywhere">{status.activitiesDir}</p>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void chooseFolder()}>{t("Choose folder")}</Button>
        <Button type="button" variant="outline" onClick={() => void importFits()}>{t("Import .fit (Garmin / Strava)")}</Button>
      </div>
      {status?.refused ? <Hint>{t("Borduro is not allowed to read this folder. On a Mac, allow it in System Settings → Privacy & Security → Files & Folders, then restart Borduro.")}</Hint>
        : status && (!found || lacking) && <Hint>{lacking ?? t("No Zwift, or no rides yet?")} {t("You can still start: import .fit files, exported from Garmin for example, connect Strava, or type your best 5 and 20-minute powers in the next step.")}</Hint>}
    </div>
  );
}

function ProfileStep({ settings, save, onSaver }: StepProps) {
  const [weightText, setWeightText] = useState(settings.weightKg !== undefined ? fmtField(settings.weightKg) : "");
  const [marginText, setMarginText] = useState(String(Math.round((1 - settings.safety) * 100)));
  const [profileDays, setProfileDays] = useState(settings.profileDays);
  const typedBests = useTypedBests(settings.typedBests);
  const [checked, setChecked] = useState(false);

  const margin = marginText.trim() === "0" ? 0 : parsePositive(marginText);
  const weightEmpty = weightText.trim() === "";
  const weight = weightEmpty ? undefined : parsePositive(weightText);
  const invalidWeight = !weightEmpty && (weight === undefined || weight < 30 || weight > 200);
  const invalidMargin = margin === undefined || margin > 20;

  useEffect(() => {
    onSaver(async () => {
      setChecked(true);
      if (invalidWeight || invalidMargin || typedBests.problem) return false;
      await save({ weightKg: weight, safety: 1 - (margin as number) / 100, profileDays, typedBests: typedBests.value });
      return true;
    });
  });

  return (
    <FieldGroup className="field-rows gap-0">
      <Field data-invalid={checked && invalidWeight} className="gap-2">
        <FieldLabel htmlFor="setup-weight">{t("Weight (optional)")}</FieldLabel>
        <InputGroup className="max-w-28">
          <InputGroupInput id="setup-weight" inputMode="decimal" placeholder="70" aria-describedby="setup-weight-note" aria-invalid={checked && invalidWeight} value={weightText} onChange={(event) => setWeightText(event.target.value)} />
          <InputGroupAddon align="inline-end"><InputGroupText>kg</InputGroupText></InputGroupAddon>
        </InputGroup>
        {checked && invalidWeight ? <FieldError id="setup-weight-note">{t("Enter a weight between 30 and 200 kg.")}</FieldError>
          : <FieldDescription id="setup-weight-note">{t("Shows your W/kg in your profile and next to your rivals.")}</FieldDescription>}
      </Field>
      <Field data-invalid={checked && invalidMargin} className="gap-2">
        <FieldLabel htmlFor="setup-margin">{t("Safety margin")}</FieldLabel>
        <InputGroup className="max-w-28">
          <InputGroupInput id="setup-margin" inputMode="decimal" aria-describedby="setup-margin-note" aria-invalid={checked && invalidMargin} value={marginText} onChange={(event) => setMarginText(event.target.value)} />
          <InputGroupAddon align="inline-end"><InputGroupText>%</InputGroupText></InputGroupAddon>
        </InputGroup>
        {checked && invalidMargin ? <FieldError id="setup-margin-note">{t("Enter a margin between 0 and 20%.")}</FieldError>
          : <FieldDescription id="setup-margin-note">{t("Reduction applied to your personal bests (0 to 20%).")}</FieldDescription>}
      </Field>
      <Field className="gap-2">
        <FieldTitle id="setup-window-label">{t("Profile period")}</FieldTitle>
        <ToggleGroup
          variant="outline"
          type="single"
          value={String(profileDays)}
          onValueChange={(value) => { if (value === "90" || value === "0") setProfileDays(Number(value)); }}
          aria-labelledby="setup-window-label"
          className="w-fit!"
        >
          <ToggleGroupItem value="90">{t("90 days")}</ToggleGroupItem>
          <ToggleGroupItem value="0">{t("All time")}</ToggleGroupItem>
        </ToggleGroup>
        <FieldDescription>{t("The last 90 days better reflect your current form.")}</FieldDescription>
      </Field>
      <TypedBestsField id="setup-bests" typed={typedBests} safety={invalidMargin ? settings.safety : 1 - margin / 100} checked={checked} />
    </FieldGroup>
  );
}

function StravaStep(props: { status?: StravaStatusMessage; onChange: (s: StravaStatusMessage) => void; weightKg?: number; onUseWeight: (kg: number) => void }) {
  return (
    <div className="grid gap-3">
      <p className="flex items-center gap-1.5 text-sm font-[580]"><StravaMark />{t("Optional")}</p>
      <Hint>{t("Connect once; later, “Update from Strava” in Settings or Profile reads only the new rides.")}</Hint>
      <StravaPanel status={props.status} onChange={props.onChange} weightKg={props.weightKg} onUseWeight={props.onUseWeight} />
    </div>
  );
}

function SensorsStep() {
  return (
    <div className="grid gap-3">
      <Hint>{t("Optional: connect your power meter or smart trainer, and your heart rate strap. Borduro only reads them, with or without a game.")}</Hint>
      <SensorPanel />
    </div>
  );
}

function CoachStep({ settings, save, onSaver, onTested }: StepProps & { onTested: (ok?: boolean) => void }) {
  const [ai, setAi] = useState(() => aiFieldsOf(settings));

  useEffect(() => {
    onSaver(async () => {
      // The field says what is wrong with the address.
      if (!aiAddressValid(ai)) return false;
      await save(ai);
      return true;
    });
  });

  const test = async () => {
    if (!aiAddressValid(ai)) return { ok: false, message: t("Fix the highlighted fields first.") };
    try {
      setAi(aiFieldsOf(await save(ai)));
      const result = await window.coach.checkCoach();
      onTested(result.ok);
      return result;
    } catch (error) {
      onTested(false);
      throw error;
    }
  };

  const edit = (patch: Partial<AiFields>) => {
    setAi((cur) => ({ ...cur, ...patch }));
    // The last test was the one of another AI.
    onTested(undefined);
  };

  return <CoachAiPanel idPrefix="setup-ai" value={ai} saved={settings} onChange={edit} onTest={test} />;
}

function VoiceStep({ settings, change, voice }: StepProps & { voice: ReturnType<typeof useWhisperStatus> }) {
  const setting = voiceForLanguage(settings.voiceName, settings.language);
  // A chosen system voice needs no download.
  const natural = neuralVoice(setting || DEFAULT_NEURAL_VOICE[settings.language]);
  const neural = statusFor(useNeuralVoiceStatus(), setting);
  const speechMB = voice.status?.downloadMB;
  const bothMissing =
    settings.voiceEnabled && natural && neural?.model === "missing" && neural.engine !== "unavailable" && speechMB !== undefined;
  return (
    <FieldGroup className="field-rows gap-0">
      {bothMissing && (
        <div className="grid gap-2 pb-4">
          <p className="text-sm font-[580]">{t("Two one-time downloads")}</p>
          <Hint>
            {t("The coach's natural voice ({voice} MB) and the speech model for voice questions ({speech} MB). Both then work without the network. You can also do it later in Settings.", {
              voice: modelMB(natural.model),
              speech: speechMB,
            })}
          </Hint>
          <Button
            type="button"
            className="w-fit"
            onClick={() => {
              void window.coach.downloadNeuralVoice(natural.id);
              void voice.download();
            }}
          >
            {t("Download both ({mb} MB)", { mb: modelMB(natural.model) + speechMB })}
          </Button>
        </div>
      )}
      <Field orientation="horizontal" className="items-center justify-between gap-3">
        <FieldContent className="min-w-0">
          <FieldLabel htmlFor="setup-voice">{t("Coach voice")}</FieldLabel>
          <FieldDescription>{t("Reads advice aloud in your headphones.")}</FieldDescription>
        </FieldContent>
        <Switch id="setup-voice" checked={settings.voiceEnabled} onCheckedChange={(on) => change({ voiceEnabled: on })} />
      </Field>
      {settings.voiceEnabled && (
        <VoicePicker id="setup-voice-name" language={settings.language} value={settings.voiceName} onChange={(name) => change({ voiceName: name })} />
      )}
      <Field orientation="horizontal" className="items-center justify-between gap-3">
        <FieldContent className="min-w-0">
          <FieldLabel htmlFor="setup-sfx">{t("Interface sounds")}</FieldLabel>
          <FieldDescription>{t("Quiet sounds for buttons, the start of a race and each verdict. They stop when the coach speaks.")}</FieldDescription>
        </FieldContent>
        <Switch id="setup-sfx" checked={settings.sfxEnabled} onCheckedChange={(on) => change({ sfxEnabled: on })} />
      </Field>
      <div className="grid gap-2">
        <p className="text-sm font-[580]">{t("Voice input")}</p>
        <Hint>{t("Ask questions out loud during the race. Speech is transcribed on this computer and the recording is deleted right away.")}</Hint>
        <VoiceInputPanel status={voice.status} onDownload={() => void voice.download()} onRecheck={() => void voice.recheck()} />
      </div>
    </FieldGroup>
  );
}

function RaceStep({ settings, save, change, onSaver }: StepProps) {
  const [sauceUrl, setSauceUrl] = useState(settings.sauceUrl);
  const [sauceMessage, setSauceMessage] = useState("");

  useEffect(() => {
    onSaver(async () => {
      if (settings.rivalsEnabled && !validAddress(sauceUrl)) return false;
      await save({ sauceUrl });
      return true;
    });
  });

  const testSauce = async () => {
    if (!validAddress(sauceUrl)) return;
    setSauceMessage(t("Testing Sauce…"));
    try {
      await save({ sauceUrl, rivalsEnabled: true });
      setSauceMessage((await window.coach.checkSauce()).message);
    } catch {
      setSauceMessage(t("Could not test Sauce for Zwift."));
    }
  };

  return (
    <FieldGroup className="field-rows gap-0">
      <Field orientation="horizontal" className="items-center justify-between gap-3">
        <FieldContent className="min-w-0">
          <FieldLabel htmlFor="setup-alerts">{t("The coach speaks first")}</FieldLabel>
          <FieldDescription>{t("Short alerts without a question: reserve thresholds, heart rate, a lost sensor, a climb ahead, the last kilometres. At most one every 90 seconds unless it matters more.")}</FieldDescription>
        </FieldContent>
        <Switch id="setup-alerts" checked={settings.alertsEnabled} onCheckedChange={(on) => change({ alertsEnabled: on })} />
      </Field>
      <Field orientation="horizontal" className="items-center justify-between gap-3">
        <FieldContent className="min-w-0">
          <FieldLabel htmlFor="setup-auto-start" className="flex items-center gap-1.5">{t("Auto-start when you ride")}</FieldLabel>
          <FieldDescription>{t("Opens the race window as soon as a ride is detected in your game.")}</FieldDescription>
        </FieldContent>
        <Switch id="setup-auto-start" checked={settings.autoStartRace} onCheckedChange={(on) => change({ autoStartRace: on })} />
      </Field>
      <Field orientation="horizontal" className="items-center justify-between gap-3">
        <FieldContent className="min-w-0">
          <FieldLabel htmlFor="setup-rivals">{t("Read nearby riders")}</FieldLabel>
          <FieldDescription>{t("Zwift only: name, flag, watts and heart rate from the Sauce for Zwift app (names are not saved). Without Zwift, leave this option as it is.")}</FieldDescription>
        </FieldContent>
        <Switch id="setup-rivals" checked={settings.rivalsEnabled} onCheckedChange={(on) => change({ rivalsEnabled: on })} />
      </Field>
      {settings.rivalsEnabled && (
        <AddressField
          id="setup-sauce-url"
          label={t("Sauce for Zwift URL")}
          value={sauceUrl}
          onChange={setSauceUrl}
          action={<Button type="button" variant="outline" onClick={() => void testSauce()}>{t("Test")}</Button>}
          message={sauceMessage}
        />
      )}
      <Hint>{t("Shortcuts during the race: {attack} Attack?, {status} Status?, {voice} voice question.", {
        attack: shortcut("A"),
        status: shortcut("E"),
        voice: shortcut("V"),
      })} {t("A handlebar remote can ask too: choose its keys later in Settings.")}</Hint>
    </FieldGroup>
  );
}

const shortcut = (letter: string) => (window.coach.platform === "darwin" ? `⌘⇧${letter}` : t("Ctrl Shift {letter}", { letter }));

function SummaryStep({
  settings,
  status,
  strava,
  serverOk,
  whisper,
  onEdit,
}: {
  settings: Settings;
  status?: SetupStatus;
  strava?: StravaStatusMessage;
  serverOk?: boolean;
  whisper?: WhisperStatusMessage;
  onEdit: (step: StepId) => void;
}) {
  const language = LANGUAGES.find((l) => l.code === settings.language)?.label ?? settings.language;
  const neural = statusFor(useNeuralVoiceStatus(), voiceForLanguage(settings.voiceName, settings.language));
  const voiceKind =
    neural?.model === "ready" && neural.engine !== "unavailable" && neural.engine !== "failed" ? t("natural voice")
    : neural?.model === "downloading" ? t("natural voice downloading ({percent}%)", { percent: neural.percent ?? 0 })
    : t("system voice");
  const devices = useSavedDevices(settings);
  const sensors = [devices.power?.name, devices.hr?.name].filter(Boolean).join(", ");
  const rows: { step: StepId; value: string; ok: boolean }[] = [
    { step: "language", value: language, ok: true },
    {
      step: "zwift",
      value: status?.rides ? tn(status.rides, "{n} FIT ride", "{n} FIT rides") : t("No FIT rides found"),
      ok: (status?.rides ?? 0) > 0,
    },
    {
      step: "profile",
      value: [
        settings.weightKg !== undefined ? `${fmtDecimal(settings.weightKg)} kg` : t("No weight"),
        t("{percent}% margin", { percent: Math.round((1 - settings.safety) * 100) }),
        settings.profileDays > 0 ? t("90 days") : t("All time"),
        settings.typedBests && t("you typed {best5} W over 5 min, {best20} W over 20 min", {
          best5: fmtInt(settings.typedBests.best5min),
          best20: fmtInt(settings.typedBests.best20min),
        }),
      ].filter(Boolean).join(" · "),
      ok: true,
    },
    {
      step: "strava",
      value: strava?.connected
        ? tn(strava.ridesWithPower, "Connected, {n} ride with power", "Connected, {n} rides with power")
        : t("Not connected"),
      ok: strava?.connected ?? false,
    },
    { step: "sensors", value: sensors || t("Not connected"), ok: sensors.length > 0 },
    {
      step: "coach",
      value: settings.aiMode === "none" ? t("No AI: computed answers")
        : settings.aiMode === "server"
          ? serverOk === true ? t("Server reachable") : serverOk === false ? t("Server not reachable") : t("Not tested")
          : serverOk === true ? t("Your model answers") : serverOk === false ? t("Your model did not answer") : t("Not tested"),
      ok: settings.aiMode === "none" || serverOk === true,
    },
    {
      step: "voice",
      value: [
        settings.voiceEnabled ? `${t("Spoken answers")} (${voiceKind})` : t("Silent coach"),
        whisper?.ready
          ? t("voice questions ready")
          : whisper?.state === "downloading"
            ? t("speech model downloading ({percent}%)", { percent: whisper.percent ?? 0 })
            : t("no voice questions"),
      ].join(" · "),
      ok: settings.voiceEnabled,
    },
    {
      step: "race",
      value: [
        settings.alertsEnabled ? t("Alerts on") : t("Alerts off"),
        settings.autoStartRace ? t("Auto-start on") : t("Auto-start off"),
        settings.rivalsEnabled ? t("Nearby riders on") : t("Nearby riders off"),
      ].join(" · "),
      ok: true,
    },
  ];
  return (
    <ul className="stagger text-sm">
      {rows.map((row) => (
        <li key={row.step} className="summary-row">
          <span className="summary-mark" data-ok={row.ok} aria-hidden>
            {row.ok && <Check className="size-3" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-[600]">{stepTitle(row.step)}</span>
            <span className="block text-muted-foreground wrap-anywhere">{row.value}</span>
          </span>
          <Button type="button" variant="ghost" size="sm" data-sfx="none" onClick={() => onEdit(row.step)}>{t("Edit")}</Button>
        </li>
      ))}
    </ul>
  );
}
