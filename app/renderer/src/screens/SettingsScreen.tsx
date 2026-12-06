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
    setMessage(testServer ? "Test du serveur…" : "Enregistrement…");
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
      setMessage(testServer ? (await window.coach.checkServer()).message : "Réglages enregistrés.");
    } catch {
      setMessage(testServer ? "Impossible de tester le serveur." : "Impossible d’enregistrer les réglages.");
    } finally {
      setBusy(false);
    }
  };

  const testSauce = async () => {
    setSauceMessage("Test de Sauce…");
    try {
      const updated = await window.coach.setSettings({ rivalsEnabled, sauceUrl });
      onSaved(updated);
      setSauceMessage((await window.coach.checkSauce()).message);
    } catch {
      setSauceMessage("Impossible de tester Sauce for Zwift.");
    }
  };

  const testStrava = async () => {
    setStravaStatus({ ok: false, rides: [], weekKm: 0, weekHours: 0, message: "Connexion à Strava…" });
    try {
      const updated = await window.coach.setSettings({ stravaToken });
      onSaved(updated);
      setStravaStatus(await window.coach.checkStrava());
    } catch {
      setStravaStatus({ ok: false, rides: [], weekKm: 0, weekHours: 0, message: "Impossible de joindre Strava." });
    }
  };

  const downloadModel = async () => {
    setDownloading(0);
    try {
      const res = await window.coach.downloadWhisperModel("tiny");
      if (res.ok) {
        setWhisper(await window.coach.whisperStatus());
      } else {
        setWhisper((cur) => ({ ready: false, binaryPath: cur?.binaryPath, message: res.error ?? "Téléchargement échoué." }));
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
      setMessage("Impossible d’ouvrir le sélecteur de dossier.");
    }
  };

  const importFits = async () => {
    try {
      const { imported } = await window.coach.importFitFiles();
      if (imported > 0) {
        setMessage(`${imported} fichier${imported > 1 ? "s" : ""} .fit importé${imported > 1 ? "s" : ""} dans ton profil.`);
        onProfileReload?.();
      }
    } catch {
      setMessage("Impossible d’importer les fichiers .fit.");
    }
  };

  return (
    <form onSubmit={(event) => { event.preventDefault(); void save(false); }}>
      <PageHeading title="Réglages" actions={
        <Button type="submit" className="min-h-11" disabled={!valid || busy}>Enregistrer</Button>
      }>
        {message && <p role="status" className="flex items-center gap-2">{busy && <Spinner />}{message}</p>}
      </PageHeading>
      <div className="workspace-grid">
        <div className="grid gap-6">
          <section aria-labelledby="profile-settings">
            <h2 className="section-title mb-4" id="profile-settings">Profil et effort</h2>
            <FieldGroup className="gap-4">
              <Field orientation="horizontal" className="items-center gap-2">
                <FieldContent className="min-w-0">
                  <FieldTitle className="flex items-center gap-1.5"><ZwiftMark size={14} />Dossier des sorties</FieldTitle>
                  <FieldDescription className="wrap-anywhere">{dir || "Documents/Zwift/Activities"}</FieldDescription>
                </FieldContent>
                <Button type="button" variant="outline" onClick={() => void choose()}>Choisir</Button>
              </Field>
              <Field orientation="horizontal" className="items-center gap-2">
                <FieldContent className="min-w-0">
                  <FieldTitle>Autres sorties (.fit Garmin / Strava)</FieldTitle>
                  <FieldDescription>Ajoute des fichiers .fit exportés pour enrichir ta courbe de puissance.</FieldDescription>
                </FieldContent>
                <Button type="button" variant="outline" onClick={() => void importFits()}>Importer</Button>
              </Field>
              <Field className="gap-2">
                <FieldTitle id="profile-window-label">Période du profil</FieldTitle>
                <ToggleGroup
                  variant="outline"
                  type="single"
                  value={String(profileDays)}
                  onValueChange={(value) => { if (value === "90" || value === "0") setProfileDays(Number(value)); }}
                  aria-labelledby="profile-window-label"
                  className="w-fit"
                >
                  <ToggleGroupItem value="90">90 jours</ToggleGroupItem>
                  <ToggleGroupItem value="0">Tout l’historique</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription>Les 90 derniers jours reflètent mieux ta forme actuelle.</FieldDescription>
              </Field>
              <Field data-invalid={invalidWeight} className="gap-2">
                <FieldLabel htmlFor="weight">Poids (facultatif)</FieldLabel>
                <InputGroup className="max-w-28">
                  <InputGroupInput id="weight" inputMode="decimal" placeholder="70" aria-describedby={invalidWeight ? "weight-error" : "weight-help"} aria-invalid={invalidWeight} value={weightText} onChange={(event) => setWeightText(event.target.value)} />
                  <InputGroupAddon align="inline-end"><InputGroupText>kg</InputGroupText></InputGroupAddon>
                </InputGroup>
                {invalidWeight ? <FieldError id="weight-error">Saisis un poids entre 30 et 200 kg.</FieldError>
                  : <FieldDescription id="weight-help">Affiche tes W/kg dans ton profil et face aux rivaux.</FieldDescription>}
              </Field>
              <Field data-invalid={invalidMargin} className="gap-2">
                <FieldLabel htmlFor="margin">Marge de sécurité</FieldLabel>
                <InputGroup className="max-w-28">
                  <InputGroupInput id="margin" inputMode="decimal" aria-describedby={invalidMargin ? "margin-error" : "margin-help"} aria-invalid={invalidMargin} value={marginText} onChange={(event) => setMarginText(event.target.value)} />
                  <InputGroupAddon align="inline-end"><InputGroupText>%</InputGroupText></InputGroupAddon>
                </InputGroup>
                {invalidMargin ? <FieldError id="margin-error">Saisis une marge entre 0 et 20 %.</FieldError>
                  : <FieldDescription id="margin-help">Réduction appliquée à tes records (0 à 20 %).</FieldDescription>}
              </Field>
              <Field data-invalid={invalidDelta} className="gap-2">
                <FieldLabel htmlFor="attack">Relance par défaut</FieldLabel>
                <InputGroup className="max-w-28">
                  <InputGroupInput id="attack" inputMode="decimal" aria-describedby={invalidDelta ? "attack-error" : "attack-help"} aria-invalid={invalidDelta} value={deltaText} onChange={(event) => setDeltaText(event.target.value)} />
                  <InputGroupAddon align="inline-end"><InputGroupText>W</InputGroupText></InputGroupAddon>
                </InputGroup>
                {invalidDelta ? <FieldError id="attack-error">Saisis une relance entre 10 et 500 W.</FieldError>
                  : <FieldDescription id="attack-help">Watts ajoutés à ta moyenne sur 30 s pour une attaque sans puissance précisée.</FieldDescription>}
              </Field>
            </FieldGroup>
          </section>
          <Separator />
          <section aria-labelledby="sensor-settings">
            <h2 className="section-title mb-4" id="sensor-settings">Capteurs mémorisés</h2>
            <FieldGroup className="gap-3">
              {(["power", "hr"] as const).map((kind) => (
                <Field key={kind} orientation="horizontal">
                  <FieldContent className="min-w-0">
                    <FieldTitle>{kind === "power" ? "Capteur de puissance" : "Ceinture cardio"}</FieldTitle>
                    <FieldDescription className="wrap-anywhere">{devices[kind]?.name ?? "Aucun appareil"}</FieldDescription>
                  </FieldContent>
                  {devices[kind] && (
                    <Button type="button" variant="outline" size="sm" onClick={() => {
                      window.coach.forgetBle(kind);
                      setDevices((current) => ({ ...current, [kind]: undefined }));
                    }}>Oublier</Button>
                  )}
                </Field>
              ))}
            </FieldGroup>
            <Button type="button" variant="outline" className="mt-4" onClick={onDiagnostic}>Diagnostic des capteurs</Button>
          </section>
        </div>

        <div className="grid gap-6">
          <section aria-labelledby="race-settings">
            <h2 className="section-title mb-4" id="race-settings">Apparence et course</h2>
            <FieldGroup className="gap-4">
              <Field className="gap-2">
                <FieldTitle id="theme-mode-label">Thème de l’application</FieldTitle>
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
                  <ToggleGroupItem value="system">Système</ToggleGroupItem>
                  <ToggleGroupItem value="light">Clair</ToggleGroupItem>
                  <ToggleGroupItem value="dark">Sombre</ToggleGroupItem>
                </ToggleGroup>
              </Field>
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="voice-enabled">Voix du coach</FieldLabel>
                  <FieldDescription>Lit les conseils à voix haute dans tes écouteurs.</FieldDescription>
                </FieldContent>
                <Switch id="voice-enabled" checked={voiceEnabled} onCheckedChange={setVoiceEnabled} />
              </Field>
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="race-dark">Forcer le thème sombre en course</FieldLabel>
                  <FieldDescription>Utile si l’application est en mode clair mais que tu veux la fenêtre de course sombre.</FieldDescription>
                </FieldContent>
                <Switch id="race-dark" checked={raceDark} onCheckedChange={setRaceDark} />
              </Field>
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="auto-start" className="flex items-center gap-1.5"><ZwiftMark size={14} />Démarrage auto sur sortie Zwift</FieldLabel>
                  <FieldDescription>Ouvre la fenêtre de course dès qu’une sortie Zwift est détectée.</FieldDescription>
                </FieldContent>
                <Switch id="auto-start" checked={autoStartRace} onCheckedChange={setAutoStartRace} />
              </Field>
              {whisper && (
                <div className="grid gap-2 pt-1">
                  <p className="text-sm font-medium">Dictée vocale (Whisper local)</p>
                  <p className="text-xs text-muted-foreground" role="status">{whisper.message}</p>
                  {downloading !== undefined ? (
                    <Progress className="h-1.5" value={downloading} aria-label="Téléchargement du modèle vocal" />
                  ) : !whisper.modelPath && (
                    <Button type="button" variant="outline" size="sm" className="w-fit" onClick={() => void downloadModel()}>
                      Télécharger le modèle vocal (75 Mo)
                    </Button>
                  )}
                </div>
              )}
            </FieldGroup>
          </section>
          <Separator />
          <section aria-labelledby="rivals-settings">
            <h2 className="section-title mb-4 flex items-center gap-1.5" id="rivals-settings"><ZwiftMark />Rivaux en direct (Sauce for Zwift)</h2>
            <FieldGroup className="gap-4">
              <Field orientation="horizontal" className="items-center justify-between gap-3">
                <FieldContent className="min-w-0">
                  <FieldLabel htmlFor="rivals-enabled">Lire les coureurs autour</FieldLabel>
                  <FieldDescription>Récupère nom, drapeau, watts et cardio via Sauce for Zwift (en mémoire uniquement).</FieldDescription>
                </FieldContent>
                <Switch id="rivals-enabled" checked={rivalsEnabled} onCheckedChange={setRivalsEnabled} />
              </Field>
              {rivalsEnabled && (
                <>
                  <Field className="gap-2">
                    <FieldLabel htmlFor="sauce-url">Adresse Sauce for Zwift</FieldLabel>
                    <div className="flex gap-2">
                      <Input id="sauce-url" value={sauceUrl} onChange={(event) => setSauceUrl(event.target.value)} />
                      <Button type="button" variant="outline" onClick={() => void testSauce()}>Tester</Button>
                    </div>
                    {sauceMessage && <FieldDescription role="status">{sauceMessage}</FieldDescription>}
                  </Field>
                  <Collapsible>
                    <CollapsibleTrigger asChild>
                      <Button type="button" variant="ghost" size="sm" className="-ml-2 [&[data-state=open]>svg]:rotate-180">
                        Comment configurer en 3 étapes<ChevronDown aria-hidden />
                      </Button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="mt-1 grid gap-1 text-xs text-muted-foreground">
                      <p>1. Crée un 2ᵉ compte Zwift gratuit (ex. tonmail+obs@gmail.com, sans abonnement).</p>
                      <p>2. Connecte Sauce for Zwift avec ce compte pour observer ta course.</p>
                      <p>3. Borduro se connecte automatiquement dès que Sauce tourne sur cet ordinateur.</p>
                    </CollapsibleContent>
                  </Collapsible>
                </>
              )}
            </FieldGroup>
          </section>
          <Separator />
          <section aria-labelledby="strava-settings">
            <h2 className="section-title mb-4 flex items-center gap-1.5" id="strava-settings"><StravaMark />Strava (facultatif)</h2>
            <FieldGroup className="gap-3">
              <Field className="gap-2">
                <FieldLabel htmlFor="strava-token">Jeton d’accès Strava</FieldLabel>
                <div className="flex gap-2">
                  <Input id="strava-token" type="password" autoComplete="off" placeholder="OAuth access token" value={stravaToken} onChange={(event) => setStravaToken(event.target.value)} />
                  <Button type="button" variant="outline" onClick={() => void testStrava()}>Tester</Button>
                </div>
                <FieldDescription>Lit tes propres dernières sorties Strava (l’API Strava ne donne pas accès aux sorties des autres coureurs).</FieldDescription>
              </Field>
              {stravaStatus && <p className="text-xs text-muted-foreground" role="status">{stravaStatus.message}</p>}
            </FieldGroup>
          </section>
          <Separator />
          <section aria-labelledby="server-settings">
            <h2 className="section-title mb-4" id="server-settings">Serveur du coach</h2>
            <FieldGroup className="gap-4">
              <Field className="gap-2">
                <FieldLabel htmlFor="server-url">Adresse du serveur</FieldLabel>
                <Input id="server-url" value={serverUrl} onChange={(event) => setServerUrl(event.target.value)} />
              </Field>
              <Field className="gap-2">
                <FieldLabel htmlFor="server-token">Jeton d’abonné</FieldLabel>
                <Input id="server-token" type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} />
              </Field>
            </FieldGroup>
            <Button type="button" variant="outline" className="mt-4" onClick={() => void save(true)} disabled={!valid || busy}>Enregistrer et tester</Button>
            <p className="mt-3 text-xs text-muted-foreground">Tes sorties FIT, tes watts bruts et tes enregistrements vocaux restent sur cet ordinateur.</p>
          </section>
        </div>
      </div>
    </form>
  );
}
