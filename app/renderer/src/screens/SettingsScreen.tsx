import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import { Spinner } from "@/components/affectui/spinner";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from "@/components/ui/input-group";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { StravaStatusMessage, WhisperStatusMessage } from "../../../shared/api";
import { isLanguage, LANGUAGES, t, tn } from "../../../shared/i18n";
import type { Settings, ThemeMode } from "../../../shared/settings";
import { PageHeading, StravaMark, ZwiftMark } from "../components/Shell";
import { parsePositive } from "../format";

export function SettingsScreen({ settings, onSaved, onProfileReload, onDiagnostic }: {
  settings: Settings;
  onSaved: (settings: Settings) => void;
  onProfileReload?: () => void;
  onDiagnostic: () => void;
}) {
  const [devices, setDevices] = useState(settings.devices);
  const [dir, setDir] = useState(settings.activitiesDir);
  const [profileDays, setProfileDays] = useState(settings.profileDays);
  const [weightText, setWeightText] = useState(settings.weightKg !== undefined ? String(settings.weightKg) : "");
  const [marginText, setMarginText] = useState(String(Math.round((1 - settings.safety) * 100)));
  const [deltaText, setDeltaText] = useState(String(settings.attackDeltaW));
  const [language, setLanguageChoice] = useState(settings.language);
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);
  const [voiceEnabled, setVoiceEnabled] = useState(settings.voiceEnabled);
  const [raceDark, setRaceDark] = useState(settings.raceDark);
  const [autoStartRace, setAutoStartRace] = useState(settings.autoStartRace);
  const [rivalsEnabled, setRivalsEnabled] = useState(settings.rivalsEnabled);
  const [sauceUrl, setSauceUrl] = useState(settings.sauceUrl);
  const [sauceMessage, setSauceMessage] = useState("");
  const [stravaToken, setStravaToken] = useState(settings.stravaToken);
  const [stravaStatus, setStravaStatus] = useState<StravaStatusMessage>();
  const [whisper, setWhisper] = useState<WhisperStatusMessage>();
  const [downloading, setDownloading] = useState<number | undefined>();
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [token, setToken] = useState(settings.token);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void window.coach.whisperStatus().then(setWhisper, () => undefined);
    return window.coach.onWhisperDownloadProgress(setDownloading);
  }, []);

  const margin = marginText.trim() === "0" ? 0 : parsePositive(marginText);
  const delta = parsePositive(deltaText);
  const weightEmpty = weightText.trim() === "";
  const weight = weightEmpty ? undefined : parsePositive(weightText);
  const invalidWeight = !weightEmpty && (weight === undefined || weight < 30 || weight > 200);
  const invalidMargin = margin === undefined || margin > 20;
  const invalidDelta = delta === undefined || delta < 10 || delta > 500;
  const valid = !invalidMargin && !invalidDelta && !invalidWeight;

  const save = async (testServer: boolean) => {
    if (!valid || busy) return;
    setBusy(true);
    setMessage(testServer ? t("Testing the server…") : t("Saving…"));
    try {
      const updated = await window.coach.setSettings({
        activitiesDir: dir,
        profileDays,
        weightKg: weight,
        safety: 1 - margin / 100,
        attackDeltaW: delta,
        theme,
        voiceEnabled,
        raceDark,
        autoStartRace,
        rivalsEnabled,
        sauceUrl,
        stravaToken,
        serverUrl,
        token,
      });
      setServerUrl(updated.serverUrl);
      setSauceUrl(updated.sauceUrl);
      onSaved(updated);
      setMessage(testServer ? (await window.coach.checkServer()).message : t("Settings saved."));
    } catch {
      setMessage(testServer ? t("Could not test the server.") : t("Could not save settings."));
    } finally {
      setBusy(false);
    }
  };

  const testSauce = async () => {
    setSauceMessage(t("Testing Sauce…"));
    try {
      const updated = await window.coach.setSettings({ rivalsEnabled, sauceUrl });
      onSaved(updated);
      setSauceMessage((await window.coach.checkSauce()).message);
    } catch {
      setSauceMessage(t("Could not test Sauce for Zwift."));
    }
  };

  const testStrava = async () => {
    setStravaStatus({ ok: false, rides: [], weekKm: 0, weekHours: 0, message: t("Connecting to Strava…") });
    try {
      const updated = await window.coach.setSettings({ stravaToken });
      onSaved(updated);
      setStravaStatus(await window.coach.checkStrava());
    } catch {
      setStravaStatus({ ok: false, rides: [], weekKm: 0, weekHours: 0, message: t("Could not reach Strava.") });
    }
  };

  const downloadModel = async () => {
    setDownloading(0);
    try {
      const res = await window.coach.downloadWhisperModel("tiny");
      if (res.ok) {
        setWhisper(await window.coach.whisperStatus());
      } else {
        setWhisper((cur) => ({ ready: false, binaryPath: cur?.binaryPath, message: res.error ?? t("Download failed.") }));
      }
    } finally {
      setDownloading(undefined);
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
    <form onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <PageHeading title={t("Settings")} actions={
        <Button type="submit" className="min-h-11" disabled={!valid || busy}>{t("Save")}</Button>
      }>
        {message && <p role="status" className="flex items-center gap-2">{busy && <Spinner />}{message}</p>}
      </PageHeading>
      <div className="workspace-grid">
        <div className="grid gap-6">
          <section aria-labelledby="profile-settings">
            <h2 className="section-title mb-4" id="profile-settings">{t("Profile and effort")}</h2>
            <FieldGroup className="gap-4">
              <Field orientation="horizontal" className="items-center gap-2">
                <FieldContent className="min-w-0">
                  <FieldTitle className="flex items-center gap-1.5"><ZwiftMark size={14} />{t("Rides folder")}</FieldTitle>
                  <FieldDescription className="wrap-anywhere">{dir || "Documents/Zwift/Activities"}</FieldDescription>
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
              <Field className="gap-2">
                <FieldTitle id="profile-window-label">{t("Profile period")}</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  type="single"
                  value={String(profileDays)}
                  onValueChange={(value) => { if (value === "90" || value === "0") setProfileDays(Number(value)); }}
                  aria-labelledby="profile-window-label"
                  className="w-fit"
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
                  : <FieldDescription id="attack-help">{t("Watts added to your 30 s average for an attack with no power given.")}</FieldDescription>}
              </Field>
            </FieldGroup>
          </section>
          <Separator />
          <section aria-labelledby="sensor-settings">
            <h2 className="section-title mb-4" id="sensor-settings">{t("Saved sensors")}</h2>
            <FieldGroup className="gap-3">
              {(["power", "hr"] as const).map((kind) => (
                <Field key={kind} orientation="horizontal">
                  <FieldContent className="min-w-0">
                    <FieldTitle>{kind === "power" ? t("Power meter") : t("Heart rate monitor")}</FieldTitle>
                    <FieldDescription className="wrap-anywhere">{devices[kind]?.name ?? t("No device")}</FieldDescription>
                  </FieldContent>
                  {devices[kind] && (
                    <Button type="button" variant="outline" size="sm" onClick={() => {
                      window.coach.forgetBle(kind);
                      setDevices((current) => ({ ...current, [kind]: undefined }));
                    }}>{t("Forget")}</Button>
                  )}
                </Field>
              ))}
            </FieldGroup>
            <Button type="button" variant="outline" className="mt-4" onClick={onDiagnostic}>{t("Sensor diagnostics")}</Button>
          </section>
        </div>

        <div className="grid gap-6">
          <section aria-labelledby="race-settings">
            <h2 className="section-title mb-4" id="race-settings">{t("Appearance and racing")}</h2>
            <FieldGroup className="gap-4">
              <Field className="gap-2">
                <FieldTitle id="language-label">{t("Language")}</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  type="single"
                  value={language}
                  onValueChange={(value) => {
                    if (isLanguage(value)) {
                      setLanguageChoice(value);
                      void window.coach.setSettings({ language: value }).then(onSaved, () => undefined);
                    }
                  }}
                  aria-labelledby="language-label"
                  className="w-fit"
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
                  value={theme}
                  onValueChange={(value) => {
                    if (value === "system" || value === "light" || value === "dark") {
                      setTheme(value);
                      void window.coach.setSettings({ theme: value }).then(onSaved, () => undefined);
                    }
                  }}
                  aria-labelledby="theme-mode-label"
                  className="w-fit"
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
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="race-dark">{t("Force dark theme during races")}</FieldLabel>
                  <FieldDescription>{t("Useful when the app is in light mode but you want a dark race window.")}</FieldDescription>
                </FieldContent>
                <Switch id="race-dark" checked={raceDark} onCheckedChange={setRaceDark} />
              </Field>
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="auto-start" className="flex items-center gap-1.5"><ZwiftMark size={14} />{t("Auto-start on a Zwift ride")}</FieldLabel>
                  <FieldDescription>{t("Opens the race window as soon as a Zwift ride is detected.")}</FieldDescription>
                </FieldContent>
                <Switch id="auto-start" checked={autoStartRace} onCheckedChange={setAutoStartRace} />
              </Field>
              {whisper && (
                <div className="grid gap-2 pt-1">
                  <p className="text-sm font-medium">{t("Voice input (local Whisper)")}</p>
                  <p className="text-xs text-muted-foreground" role="status">{whisper.message}</p>
                  {downloading !== undefined ? (
                    <Progress className="h-1.5" value={downloading} aria-label={t("Downloading the speech model")} />
                  ) : !whisper.modelPath && (
                    <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => void downloadModel()}>
                      {t("Download speech model (75 MB)")}
                    </Button>
                  )}
                </div>
              )}
            </FieldGroup>
          </section>
          <Separator />
          <section aria-labelledby="rivals-settings">
            <h2 className="section-title mb-4 flex items-center gap-1.5" id="rivals-settings"><ZwiftMark />{t("Live rivals (Sauce for Zwift)")}</h2>
            <FieldGroup className="gap-4">
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="rivals-enabled">{t("Read nearby riders")}</FieldLabel>
                  <FieldDescription>{t("Gets name, flag, watts and heart rate from Sauce for Zwift (kept in memory only).")}</FieldDescription>
                </FieldContent>
                <Switch id="rivals-enabled" checked={rivalsEnabled} onCheckedChange={setRivalsEnabled} />
              </Field>
              {rivalsEnabled && (
                <>
                  <Field className="gap-2">
                    <FieldLabel htmlFor="sauce-url">{t("Sauce for Zwift URL")}</FieldLabel>
                    <div className="flex gap-2">
                      <Input id="sauce-url" value={sauceUrl} onChange={(event) => setSauceUrl(event.target.value)} />
                      <Button type="button" variant="outline" onClick={() => void testSauce()}>{t("Test")}</Button>
                    </div>
                    {sauceMessage && <FieldDescription role="status">{sauceMessage}</FieldDescription>}
                  </Field>
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180">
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
          <Separator />
          <section aria-labelledby="strava-settings">
            <h2 className="section-title mb-4 flex items-center gap-1.5" id="strava-settings"><StravaMark />{t("Strava (optional)")}</h2>
            <FieldGroup className="gap-3">
              <Field className="gap-2">
                <FieldLabel htmlFor="strava-token">{t("Strava access token")}</FieldLabel>
                <div className="flex gap-2">
                  <Input id="strava-token" type="password" autoComplete="off" placeholder={t("OAuth access token")} value={stravaToken} onChange={(event) => setStravaToken(event.target.value)} />
                  <Button type="button" variant="outline" onClick={() => void testStrava()}>{t("Test")}</Button>
                </div>
                <FieldDescription>{t("Reads your own recent Strava rides (the Strava API gives no access to other riders’ rides).")}</FieldDescription>
              </Field>
              {stravaStatus && <p className="text-xs text-muted-foreground" role="status">{stravaStatus.message}</p>}
            </FieldGroup>
          </section>
          <Separator />
          <section aria-labelledby="server-settings">
            <h2 className="section-title mb-4" id="server-settings">{t("Coach server")}</h2>
            <FieldGroup className="gap-4">
              <Field className="gap-2">
                <FieldLabel htmlFor="server-url">{t("Server URL")}</FieldLabel>
                <Input id="server-url" value={serverUrl} onChange={(event) => setServerUrl(event.target.value)} />
              </Field>
              <Field className="gap-2">
                <FieldLabel htmlFor="server-token">{t("Access token")}</FieldLabel>
                <Input id="server-token" type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} />
              </Field>
            </FieldGroup>
            <Button type="button" variant="outline" className="mt-4" onClick={() => void save(true)} disabled={!valid || busy}>{t("Save and test")}</Button>
            <p className="mt-3 text-xs text-muted-foreground">{t("Your FIT rides, raw power data and voice recordings stay on this computer.")}</p>
          </section>
        </div>
      </div>
    </form>
  );
}
