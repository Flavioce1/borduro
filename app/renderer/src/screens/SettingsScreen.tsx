import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Spinner } from "@/components/affectui/spinner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { version } from "../../../../package.json";
import type { RestoreMessage, StravaStatusMessage } from "../../../shared/api";
import { AddressField, validAddress } from "../components/AddressField";
import { aiAddressValid, aiFieldsOf, CoachAiPanel, type CoachCheck } from "../components/CoachAiPanel";
import { DataPanel } from "../components/DataPanel";
import { GameIcon } from "../components/GameIcon";
import { RemoteKeys } from "../components/RemoteKeys";
import { ScreenReaderState, screenNotice, useScreenReader } from "../components/ScreenReaderPanel";
import { useSavedDevices } from "../components/Sensors";
import { StravaPanel } from "../components/StravaPanel";
import { TypedBestsField, useTypedBests } from "../components/TypedBests";
import { VoicePicker } from "../components/VoicePicker";
import { useWhisperStatus, VoiceInputPanel } from "../components/VoiceInputPanel";
import { isLanguage, LANGUAGES, t, tn } from "../../../shared/i18n";
import type { Settings } from "../../../shared/settings";
import { PageHeading, StravaMark, ZwiftMark } from "../components/Shell";
import { fmtField, parsePositive } from "../format";
import { useMessage } from "../lib/message";
import type { SensorKind } from "../ble/sensors";
import { configureSfx, playSfx } from "../sfx/sfx";

export function SettingsScreen({ settings, onSaved, onProfileReload, onDiagnostic, onRunSetup, strava, onStravaChange, onDirtyChange, leaving, onLeave, restored, onRestored }: {
  settings: Settings;
  onSaved: (settings: Settings) => void;
  onProfileReload?: () => void;
  onDiagnostic: () => void;
  /** Reopens the first-launch setup with the current values. */
  onRunSetup: () => void;
  strava?: StravaStatusMessage;
  onStravaChange: (status: StravaStatusMessage) => void;
  /** Tells whether the form holds changes that are not saved. */
  onDirtyChange: (dirty: boolean) => void;
  /** The rider asked to leave with unsaved changes: the form asks what to do with them. */
  leaving: boolean;
  onLeave: (leave: boolean) => void;
  /** The backup just restored: the form was opened again with its settings. */
  restored?: RestoreMessage;
  onRestored: (result: RestoreMessage & { ok: true }) => void;
}) {
  const savedDevices = useSavedDevices(settings);
  const [forgotten, setForgotten] = useState<Partial<Record<SensorKind, boolean>>>({});
  const [dir, setDir] = useState(settings.activitiesDir);
  /** The folder used when none is chosen: Zwift's own, which depends on the system and the Zwift version. */
  const [defaultDir, setDefaultDir] = useState("");
  useEffect(() => {
    window.coach.setupStatus().then((status) => setDefaultDir(status.activitiesDir), () => undefined);
  }, []);
  const [profileDays, setProfileDays] = useState(settings.profileDays);
  const typedBests = useTypedBests(settings.typedBests);
  const [weightText, setWeightText] = useState(settings.weightKg !== undefined ? fmtField(settings.weightKg) : "");
  const [marginText, setMarginText] = useState(String(Math.round((1 - settings.safety) * 100)));
  const [deltaText, setDeltaText] = useState(fmtField(settings.attackDeltaW));
  const [language, setLanguageChoice] = useState(settings.language);
  const [voiceEnabled, setVoiceEnabled] = useState(settings.voiceEnabled);
  const [voiceName, setVoiceName] = useState(settings.voiceName);
  const [alertsEnabled, setAlertsEnabled] = useState(settings.alertsEnabled);
  const [sfxEnabled, setSfxEnabled] = useState(settings.sfxEnabled);
  const [sfxVolume, setSfxVolume] = useState(settings.sfxVolume);
  const [raceDark, setRaceDark] = useState(settings.raceDark);
  const [autoStartRace, setAutoStartRace] = useState(settings.autoStartRace);
  const [readGameScreen, setReadGameScreen] = useState(settings.readGameScreen);
  const [screenTrial, setScreenTrial] = useState(settings.screenTrial);
  const screenReader = useScreenReader();
  const [rivalsEnabled, setRivalsEnabled] = useState(settings.rivalsEnabled);
  const [sauceUrl, setSauceUrl] = useState(settings.sauceUrl);
  const [sauceMessage, setSauceMessage] = useMessage();
  const voice = useWhisperStatus();
  const [ai, setAi] = useState(() => aiFieldsOf(settings));
  const [message, setMessage] = useMessage();
  const [busy, setBusy] = useState(false);
  const leaveNotice = useRef<HTMLDivElement>(null);

  const margin = marginText.trim() === "0" ? 0 : parsePositive(marginText);
  const delta = parsePositive(deltaText);
  const weightEmpty = weightText.trim() === "";
  const weight = weightEmpty ? undefined : parsePositive(weightText);
  const invalidWeight = !weightEmpty && (weight === undefined || weight < 30 || weight > 200);
  const invalidMargin = margin === undefined || margin > 20;
  const invalidDelta = delta === undefined || delta < 10 || delta > 500;
  const valid = !invalidMargin && !invalidDelta && !invalidWeight && !typedBests.problem && aiAddressValid(ai) && (!rivalsEnabled || validAddress(sauceUrl));

  /** What the Save button saves. The theme, the language, the alerts and the sounds are saved as they change. */
  const form = {
    activitiesDir: dir,
    profileDays,
    typedBests: typedBests.value,
    weightKg: weight,
    attackDeltaW: delta,
    voiceEnabled,
    voiceName,
    raceDark,
    autoStartRace,
    readGameScreen,
    screenTrial,
    rivalsEnabled,
    sauceUrl,
    ...ai,
  };
  const dirty =
    !valid ||
    Math.round((1 - settings.safety) * 100) !== Math.round(margin) ||
    Object.entries(form).some(([key, value]) => value !== settings[key as keyof typeof form]);
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty]);
  useEffect(() => () => onDirtyChange(false), []);
  // "Settings saved." no longer holds once something changes again.
  useEffect(() => {
    if (dirty && message === t("Settings saved.")) setMessage();
  }, [dirty]);
  useEffect(() => {
    if (leaving) leaveNotice.current?.focus();
  }, [leaving]);

  /** Saves the whole form; true when it was saved. */
  const store = async (): Promise<boolean> => {
    if (margin === undefined || delta === undefined) return false;
    const updated = await window.coach.setSettings({ ...form, safety: 1 - margin / 100 });
    setAi(aiFieldsOf(updated));
    setSauceUrl(updated.sauceUrl);
    setWeightText(updated.weightKg !== undefined ? fmtField(updated.weightKg) : "");
    setDeltaText(fmtField(updated.attackDeltaW));
    onSaved(updated);
    return true;
  };

  const save = async (): Promise<boolean> => {
    if (!valid || busy) return false;
    setBusy(true);
    setMessage(t("Saving…"));
    try {
      await store();
      setMessage(t("Settings saved."));
      playSfx("confirm");
      return true;
    } catch {
      setMessage(t("Could not save settings."));
      playSfx("error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Saves the form, then asks whoever phrases the answers (server or own model) a test question. */
  const testCoach = async (): Promise<CoachCheck> => {
    if (!valid) return { ok: false, message: t("Fix the highlighted fields first.") };
    await store();
    return window.coach.checkCoach();
  };

  const testSauce = async () => {
    if (!validAddress(sauceUrl)) return;
    setSauceMessage(t("Testing Sauce…"));
    try {
      const updated = await window.coach.setSettings({ rivalsEnabled, sauceUrl });
      onSaved(updated);
      setSauceMessage((await window.coach.checkSauce()).message);
    } catch {
      setSauceMessage(t("Could not test Sauce for Zwift."));
    }
  };

  const toggleAlerts = (on: boolean) => {
    setAlertsEnabled(on);
    void window.coach.setSettings({ alertsEnabled: on }).then(onSaved, () => undefined);
  };

  // Like the language and the theme, interface sounds apply and are saved at once.
  const toggleSfx = (on: boolean) => {
    setSfxEnabled(on);
    void window.coach.setSettings({ sfxEnabled: on }).then(onSaved, () => undefined);
  };
  const changeSfxVolume = (volume: number) => {
    setSfxVolume(volume);
    configureSfx({ enabled: true, volume });
    void window.coach.setSettings({ sfxVolume: volume }).then(onSaved, () => undefined);
  };

  const applyStravaWeight = async (kg: number) => {
    setWeightText(fmtField(kg));
    try {
      onSaved(await window.coach.setSettings({ weightKg: kg }));
    } catch {
      // The field shows the weight; saving the form saves it again.
    }
  };

  const choose = async () => {
    try {
      const folder = await window.coach.chooseFolder();
      if (folder) setDir(folder);
    } catch {
      setMessage(t("Could not open the folder picker."));
    }
  };

  const importFits = async () => {
    try {
      const { imported } = await window.coach.importFitFiles();
      if (imported > 0) {
        setMessage(tn(imported, "{n} .fit file imported into your profile.", "{n} .fit files imported into your profile."));
        onProfileReload?.();
      }
    } catch {
      setMessage(t("Could not import the .fit files."));
    }
  };

  return (
    // The fields say what is wrong with them; the bubbles of the browser speak the system's language.
    <form noValidate onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <PageHeading title={t("Settings")} actions={
        <>
          <Button type="button" variant="outline" className="min-h-11" onClick={onRunSetup}>{t("Run setup again")}</Button>
          <Button type="submit" className="min-h-11" disabled={!valid || busy} data-sfx="none">{t("Save")}</Button>
        </>
      }>
        {message ? <p role="status" className="flex items-center gap-2">{busy && <Spinner />}{message}</p>
          : dirty && <p>{t("Changes not saved yet.")}</p>}
      </PageHeading>
      {leaving && (
        <Alert ref={leaveNotice} tabIndex={-1} className="mb-4" data-testid="unsaved-settings">
          <AlertDescription className="gap-2">
            <p>{t("Some changes are not saved.")}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={!valid || busy} onClick={() => void save().then((saved) => onLeave(saved))}>{t("Save and leave")}</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => onLeave(true)}>{t("Leave without saving")}</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => onLeave(false)}>{t("Stay")}</Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      <div className="workspace-grid settings-grid stagger">
        <div className="grid min-w-0 gap-5">
          <section className="panel panel-pad" aria-labelledby="profile-settings">
            <h2 className="section-title mb-4" id="profile-settings">{t("Profile and effort")}</h2>
            <FieldGroup className="field-rows gap-0">
              <Field orientation="horizontal" className="items-center gap-2">
                <FieldContent className="min-w-0">
                  <FieldTitle className="flex items-center gap-1.5"><ZwiftMark size={14} />{t("Rides folder")}</FieldTitle>
                  <FieldDescription className="wrap-anywhere">{dir || defaultDir || "Zwift/Activities"}</FieldDescription>
                </FieldContent>
                <Button type="button" variant="outline" onClick={() => void choose()}>{t("Choose")}</Button>
              </Field>
              <Field orientation="horizontal" className="items-center gap-2">
                <FieldContent className="min-w-0">
                  <FieldTitle>{t("Other rides (Garmin / Strava .fit)")}</FieldTitle>
                  <FieldDescription>{t("Add exported .fit files to fill out your power curve.")}</FieldDescription>
                </FieldContent>
                <Button type="button" variant="outline" onClick={() => void importFits()}>{t("Import")}</Button>
              </Field>
              <TypedBestsField id="bests" typed={typedBests} safety={invalidMargin ? settings.safety : 1 - margin / 100} checked />
              <Field className="gap-2">
                <FieldTitle id="profile-window-label">{t("Profile period")}</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  type="single"
                  value={String(profileDays)}
                  onValueChange={(value) => { if (value === "90" || value === "0") setProfileDays(Number(value)); }}
                  aria-labelledby="profile-window-label"
                  className="w-fit!"
                >
                  <ToggleGroupItem value="90">{t("90 days")}</ToggleGroupItem>
                  <ToggleGroupItem value="0">{t("All time")}</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription>{t("The last 90 days better reflect your current form.")}</FieldDescription>
              </Field>
              <Field data-invalid={invalidWeight} className="gap-2">
                <FieldLabel htmlFor="weight">{t("Weight (optional)")}</FieldLabel>
                <InputGroup className="max-w-28">
                  <InputGroupInput id="weight" inputMode="decimal" placeholder="70" aria-describedby={invalidWeight ? "weight-error" : "weight-help"} aria-invalid={invalidWeight} value={weightText} onChange={(event) => setWeightText(event.target.value)} />
                  <InputGroupAddon align="inline-end"><InputGroupText>kg</InputGroupText></InputGroupAddon>
                </InputGroup>
                {invalidWeight ? <FieldError id="weight-error">{t("Enter a weight between 30 and 200 kg.")}</FieldError>
                  : <FieldDescription id="weight-help">{t("Shows your W/kg in your profile and next to your rivals.")}</FieldDescription>}
              </Field>
              <Field data-invalid={invalidMargin} className="gap-2">
                <FieldLabel htmlFor="margin">{t("Safety margin")}</FieldLabel>
                <InputGroup className="max-w-28">
                  <InputGroupInput id="margin" inputMode="decimal" aria-describedby={invalidMargin ? "margin-error" : "margin-help"} aria-invalid={invalidMargin} value={marginText} onChange={(event) => setMarginText(event.target.value)} />
                  <InputGroupAddon align="inline-end"><InputGroupText>%</InputGroupText></InputGroupAddon>
                </InputGroup>
                {invalidMargin ? <FieldError id="margin-error">{t("Enter a margin between 0 and 20%.")}</FieldError>
                  : <FieldDescription id="margin-help">{t("Reduction applied to your personal bests (0 to 20%).")}</FieldDescription>}
              </Field>
              <Field data-invalid={invalidDelta} className="gap-2">
                <FieldLabel htmlFor="attack">{t("Default attack")}</FieldLabel>
                <InputGroup className="max-w-28">
                  <InputGroupInput id="attack" inputMode="decimal" aria-describedby={invalidDelta ? "attack-error" : "attack-help"} aria-invalid={invalidDelta} value={deltaText} onChange={(event) => setDeltaText(event.target.value)} />
                  <InputGroupAddon align="inline-end"><InputGroupText>W</InputGroupText></InputGroupAddon>
                </InputGroup>
                {invalidDelta ? <FieldError id="attack-error">{t("Enter an attack between 10 and 500 W.")}</FieldError>
                  : <FieldDescription id="attack-help">{t("Watts added to your 30 s average for an attack with no power given, always above your critical power.")}</FieldDescription>}
              </Field>
            </FieldGroup>
          </section>
          <section className="panel panel-pad" aria-labelledby="sensor-settings">
            <h2 className="section-title mb-4" id="sensor-settings">{t("Saved sensors")}</h2>
            <FieldGroup className="field-rows gap-0">
              {(["power", "hr"] as const).map((kind) => (
                <Field key={kind} orientation="horizontal">
                  <FieldContent className="min-w-0">
                    <FieldTitle>{kind === "power" ? t("Power meter") : t("Heart rate monitor")}</FieldTitle>
                    <FieldDescription className="wrap-anywhere">{(!forgotten[kind] && savedDevices[kind]?.name) || t("No device")}</FieldDescription>
                  </FieldContent>
                  {savedDevices[kind] && !forgotten[kind] && (
                    <Button type="button" variant="outline" size="sm" onClick={() => {
                      window.coach.forgetBle(kind);
                      setForgotten((current) => ({ ...current, [kind]: true }));
                    }}>{t("Forget")}</Button>
                  )}
                </Field>
              ))}
            </FieldGroup>
            <Button type="button" variant="outline" className="mt-5" onClick={onDiagnostic}>{t("Sensor diagnostics")}</Button>
          </section>
          <DataPanel unsaved={dirty} restored={restored} onRestored={onRestored} />
        </div>

        <div className="grid min-w-0 gap-5">
          <section className="panel panel-pad" aria-labelledby="race-settings">
            <h2 className="section-title mb-4" id="race-settings">{t("Appearance and racing")}</h2>
            <FieldGroup className="field-rows gap-0">
              <Field className="gap-2">
                <FieldTitle id="language-label">{t("Language")}</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  type="single"
                  value={language}
                  onValueChange={(value) => {
                    if (isLanguage(value)) {
                      setLanguageChoice(value);
                      if (weight !== undefined) setWeightText(fmtField(weight, value));
                      void window.coach.setSettings({ language: value }).then(onSaved, () => undefined);
                    }
                  }}
                  aria-labelledby="language-label"
                  className="w-fit!"
                >
                  {LANGUAGES.map(({ code, label }) => (
                    <ToggleGroupItem key={code} value={code} lang={code}>{label}</ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </Field>
              <Field className="gap-2">
                <FieldTitle id="theme-mode-label">{t("App theme")}</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  type="single"
                  value={settings.theme}
                  onValueChange={(value) => {
                    if (value === "system" || value === "light" || value === "dark") {
                      void window.coach.setSettings({ theme: value }).then(onSaved, () => undefined);
                    }
                  }}
                  aria-labelledby="theme-mode-label"
                  className="w-fit!"
                >
                  <ToggleGroupItem value="system">{t("System")}</ToggleGroupItem>
                  <ToggleGroupItem value="light">{t("Light")}</ToggleGroupItem>
                  <ToggleGroupItem value="dark">{t("Dark")}</ToggleGroupItem>
                </ToggleGroup>
              </Field>
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="voice-enabled">{t("Coach voice")}</FieldLabel>
                  <FieldDescription>{t("Reads advice aloud in your headphones.")}</FieldDescription>
                </FieldContent>
                <Switch id="voice-enabled" checked={voiceEnabled} onCheckedChange={setVoiceEnabled} />
              </Field>
              {voiceEnabled && <VoicePicker id="voice-name" language={language} value={voiceName} onChange={setVoiceName} />}
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="alerts-enabled">{t("The coach speaks first")}</FieldLabel>
                  <FieldDescription>{t("Short alerts without a question: reserve thresholds, heart rate, a lost sensor, a climb ahead, the last kilometres. At most one every 90 seconds unless it matters more.")}</FieldDescription>
                </FieldContent>
                <Switch id="alerts-enabled" checked={alertsEnabled} onCheckedChange={toggleAlerts} />
              </Field>
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="sfx-enabled">{t("Interface sounds")}</FieldLabel>
                  <FieldDescription>{t("Quiet sounds for buttons, the start of a race and each verdict. They stop when the coach speaks.")}</FieldDescription>
                </FieldContent>
                <Switch id="sfx-enabled" checked={sfxEnabled} onCheckedChange={toggleSfx} />
              </Field>
              {sfxEnabled && (
                <Field className="gap-2">
                  <FieldLabel htmlFor="sfx-volume">{t("Sound volume")}</FieldLabel>
                  <div className="flex items-center gap-3">
                    <input
                      id="sfx-volume"
                      type="range"
                      className="slider"
                      min={0}
                      max={100}
                      step={5}
                      value={Math.round(sfxVolume * 100)}
                      style={{ "--fill": `${Math.round(sfxVolume * 100)}%` } as CSSProperties}
                      aria-valuetext={`${Math.round(sfxVolume * 100)} %`}
                      onChange={(event) => changeSfxVolume(Number(event.target.value) / 100)}
                      onPointerUp={() => playSfx("confirm")}
                      onKeyUp={(event) => { if (/^(Arrow|Page|Home|End)/.test(event.key)) playSfx("confirm"); }}
                    />
                    <output htmlFor="sfx-volume" className="w-10 text-sm font-[600] text-muted-foreground [font-stretch:86%]">{Math.round(sfxVolume * 100)} %</output>
                  </div>
                </Field>
              )}
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="race-dark">{t("Force dark theme during races")}</FieldLabel>
                  <FieldDescription>{t("Useful when the app is in light mode but you want a dark race window.")}</FieldDescription>
                </FieldContent>
                <Switch id="race-dark" checked={raceDark} onCheckedChange={setRaceDark} />
              </Field>
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="auto-start" className="flex items-center gap-1.5">{t("Auto-start when you ride")}</FieldLabel>
                  <FieldDescription>{t("Opens the race window as soon as a ride is detected in your game.")}</FieldDescription>
                </FieldContent>
                <Switch id="auto-start" checked={autoStartRace} onCheckedChange={setAutoStartRace} />
              </Field>
              {voice.status && (
                <div className="grid gap-2">
                  <p className="text-sm font-[580]">{t("Voice input")}</p>
                  <VoiceInputPanel status={voice.status} onDownload={() => void voice.download()} onRecheck={() => void voice.recheck()} />
                </div>
              )}
            </FieldGroup>
          </section>
          <section className="panel panel-pad" aria-labelledby="remote-settings">
            <h2 className="section-title mb-4" id="remote-settings">{t("Handlebar remote")}</h2>
            <RemoteKeys settings={settings} onSaved={onSaved} />
          </section>
          <section className="panel panel-pad" aria-labelledby="screen-settings">
            <h2 className="section-title mb-4 flex items-center gap-1.5" id="screen-settings"><GameIcon game="rouvy" size={18} /><GameIcon game="mywhoosh" size={18} />{t("Rouvy and MyWhoosh")}</h2>
            <FieldGroup className="field-rows gap-0">
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="read-screen">{t("Show the same numbers as the game")}</FieldLabel>
                  <FieldDescription>{screenNotice()}</FieldDescription>
                </FieldContent>
                <Switch id="read-screen" checked={readGameScreen} onCheckedChange={setReadGameScreen} />
              </Field>
              {readGameScreen && settings.readGameScreen && screenReader.status && (
                <ScreenReaderState status={screenReader.status} reading={screenReader.reading} onDownload={screenReader.download} />
              )}
              {readGameScreen && (
                <Field orientation="horizontal" className="items-center justify-between gap-3">
                  <FieldContent className="min-w-0">
                    <FieldLabel htmlFor="screen-trial">{t("Record a test")}</FieldLabel>
                    <FieldDescription>{t("Every 10 s, keeps a picture of the game's numbers next to those Borduro read, on this computer, to compare them after the ride.")}</FieldDescription>
                    <Button type="button" variant="outline" size="sm" className="mt-1 w-fit" onClick={() => void window.coach.showScreenTrials()}>{t("Open the tests")}</Button>
                  </FieldContent>
                  <Switch id="screen-trial" checked={screenTrial} onCheckedChange={setScreenTrial} />
                </Field>
              )}
            </FieldGroup>
          </section>
          <section className="panel panel-pad" aria-labelledby="rivals-settings">
            <h2 className="section-title mb-4 flex items-center gap-1.5" id="rivals-settings"><ZwiftMark />{t("Live rivals (Sauce for Zwift)")}</h2>
            <FieldGroup className="field-rows gap-0">
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="rivals-enabled">{t("Read nearby riders")}</FieldLabel>
                  <FieldDescription>{t("Gets name, flag, watts and heart rate from Sauce for Zwift (names are not saved).")}</FieldDescription>
                </FieldContent>
                <Switch id="rivals-enabled" checked={rivalsEnabled} onCheckedChange={setRivalsEnabled} />
              </Field>
              {rivalsEnabled && (
                <>
                  <AddressField
                    id="sauce-url"
                    label={t("Sauce for Zwift URL")}
                    value={sauceUrl}
                    onChange={setSauceUrl}
                    action={<Button type="button" variant="outline" onClick={() => void testSauce()}>{t("Test")}</Button>}
                    message={sauceMessage}
                  />
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform">
                        {t("How to set it up in 3 steps")}<ChevronDown aria-hidden />
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-1 grid gap-1 text-xs text-muted-foreground">
                      <p>{t("1. Create a second, free Zwift account (e.g. youremail+obs@gmail.com, no subscription).")}</p>
                      <p>{t("2. Sign in to Sauce for Zwift with that account to watch your race.")}</p>
                      <p>{t("3. Borduro connects automatically as soon as Sauce is running on this computer.")}</p>
                    </CollapsibleContent>
                  </Collapsible>
                </>
              )}
            </FieldGroup>
          </section>
          <section className="panel panel-pad" aria-labelledby="strava-settings">
            <h2 className="section-title mb-4 flex items-center gap-1.5" id="strava-settings"><StravaMark />{t("Strava (optional)")}</h2>
            <StravaPanel status={strava} onChange={onStravaChange} weightKg={settings.weightKg} onUseWeight={(kg) => void applyStravaWeight(kg)} />
          </section>
          <section className="panel panel-pad" aria-labelledby="server-settings">
            <h2 className="section-title mb-4" id="server-settings">{t("Coach AI")}</h2>
            <CoachAiPanel idPrefix="settings-ai" value={ai} saved={settings} onChange={(patch) => setAi((cur) => ({ ...cur, ...patch }))} onTest={testCoach} />
            <p className="mt-4 border-t pt-3 text-[13px] text-muted-foreground">{t("Your FIT rides, raw power data and voice recordings stay on this computer.")}</p>
          </section>
        </div>
      </div>
      <p className="mt-5 text-[13px] text-muted-foreground">
        {t("Borduro {version}, under the MIT License.", { version })}{" "}
        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-[13px] text-inherit" onClick={() => void window.coach.showLicenses()}>{t("Open-source licenses")}</Button>
      </p>
    </form>
  );
}
