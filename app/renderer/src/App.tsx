import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import type { ProfileMessage, StravaStatusMessage } from "../../shared/api";
import { setLanguage, t } from "../../shared/i18n";
import { pushRecentKm, type Settings, type ThemeMode } from "../../shared/settings";
import { Shell, type Page } from "./components/Shell";
import { crossFade } from "./lib/motion";
import { RaceEngine, type RaceSource } from "./race/engine";
import { setPreferredVoice } from "./race/speech";
import { After } from "./screens/After";
import { Before } from "./screens/Before";
import { Bench } from "./screens/Bench";
import { Journal } from "./screens/Journal";
import { Profile } from "./screens/Profile";
import { Race } from "./screens/Race";
import { SettingsScreen } from "./screens/SettingsScreen";
import { SetupWizard } from "./screens/SetupWizard";
import { configureSfx, installClickSounds, playSfx } from "./sfx/sfx";

type Screen = Page | "setup" | "race" | "after" | "bench";

export function App() {
  const [screen, setScreen] = useState<Screen>("before");
  const [settings, setSettings] = useState<Settings>();
  const [profile, setProfile] = useState<ProfileMessage>();
  const [strava, setStrava] = useState<StravaStatusMessage>();
  const [engine, setEngine] = useState<RaceEngine>();
  const [startupError, setStartupError] = useState(false);
  const [journalError, setJournalError] = useState(false);
  const [journalVersion, bumpJournal] = useReducer((version: number) => version + 1, 0);
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches,
  );
  const finished = useRef<RaceEngine>(undefined);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // The language is module state read by t(): set it before any child renders.
  const language = settings?.language ?? "en";
  setLanguage(language);
  setPreferredVoice(settings?.voiceName ?? "");
  // Interface sounds follow the settings too; nothing plays before they are loaded.
  configureSfx({ enabled: settings?.sfxEnabled ?? false, volume: settings?.sfxVolume ?? 0 });
  useEffect(() => installClickSounds(), []);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const theme: ThemeMode = settings?.theme ?? "system";
  const resolvedDark = theme === "dark" || (theme === "system" && systemDark);

  // The first theme is applied before the first paint; a later change cross-fades.
  const themeApplied = useRef(false);
  useLayoutEffect(() => {
    const apply = () => {
      if (resolvedDark) document.documentElement.dataset.theme = "dark";
      else delete document.documentElement.dataset.theme;
    };
    if (themeApplied.current) crossFade(apply);
    else apply();
    themeApplied.current = true;
  }, [resolvedDark]);

  useEffect(() => {
    if (settings) window.coach.setNativeTheme(settings.theme);
  }, [settings?.theme]);
  const profileRequest = useRef(0);
  const journalRequest = useRef(0);
  const [, refresh] = useReducer((version: number) => version + 1, 0);

  const loadProfile = () => {
    const id = ++profileRequest.current;
    setProfile(undefined);
    void window.coach.getProfile().then(
      (loaded) => { if (id === profileRequest.current) setProfile(loaded); },
      () => {
        if (id === profileRequest.current) setProfile({ ok: false, error: t("Could not compute the profile.") });
      },
    );
  };

  useEffect(() => {
    void window.coach.getSettings().then(
      (loaded) => {
        setSettings(loaded);
        if (loaded.setupDone) loadProfile();
        else setScreen("setup");
      },
      () => setStartupError(true),
    );
  }, []);

  useEffect(() => {
    if (!settings?.setupDone) return;
    return window.coach.onProfileStale(() => loadProfile());
  }, [settings?.setupDone]);

  const loadStrava = () => {
    void window.coach.stravaStatus().then(setStrava, () => undefined);
  };
  useEffect(() => {
    if (!settings?.setupDone) return;
    loadStrava();
    return window.coach.onProfileStale(() => loadStrava());
  }, [settings?.setupDone]);

  const saveRace = (race: RaceEngine) => {
    // The demo ride drives the automated UI test only: it never belongs in the rider's history.
    if (race.source.kind === "demo") return;
    const id = ++journalRequest.current;
    void window.coach.saveRace(race.journal()).then(
      () => {
        if (id !== journalRequest.current) return;
        setJournalError(false);
        bumpJournal();
      },
      () => { if (id === journalRequest.current) setJournalError(true); },
    );
  };

  const start = (source: RaceSource, raceDistanceM: number) => {
    if (!profile?.ok || !settings) return;
    if (source.kind === "sensors") {
      void window.coach
        .setSettings({ recentKm: pushRecentKm(settings.recentKm, raceDistanceM / 1000) })
        .then(setSettings, () => undefined);
    }
    const race = new RaceEngine(
      profile.model,
      raceDistanceM,
      source,
      () => {
        refresh();
        if (finished.current === race) saveRace(race);
      },
      settings.attackDeltaW,
      settings.weightKg,
      recentWeekKm(strava),
    );
    race.start();
    playSfx("countdown");
    setEngine(race);
    window.coach.setWindowMode("race");
    setScreen("race");
  };

  const finish = () => {
    if (!engine) return;
    finished.current = engine;
    engine.stop();
    saveRace(engine);
    playSfx("finish");
    window.coach.setWindowMode("normal");
    setScreen("after");
  };

  const onSaved = (updated: Settings) => {
    if (
      settings?.activitiesDir !== updated.activitiesDir ||
      settings?.safety !== updated.safety ||
      settings?.profileDays !== updated.profileDays
    ) {
      loadProfile();
    }
    setSettings(updated);
  };

  const patchSettings = (patch: Partial<Settings>) => {
    setSettings((current) => (current ? { ...current, ...patch } : current));
    void window.coach.setSettings(patch).then(setSettings, () => undefined);
  };

  if (!settings) {
    return <Shell theme={theme} resolvedDark={resolvedDark}><p role="status">{startupError ? t("Could not load settings.") : t("Loading Borduro…")}</p></Shell>;
  }
  if (screen === "setup") {
    return (
      <Shell theme={theme} resolvedDark={resolvedDark} onThemeChange={(next) => patchSettings({ theme: next })}>
        <SetupWizard
          settings={settings}
          onSettings={setSettings}
          onDone={(updated) => {
            setSettings(updated);
            loadProfile();
            setScreen("before");
          }}
        />
      </Shell>
    );
  }
  if (screen === "race" && engine) {
    return (
      <Race
        engine={engine}
        voiceEnabled={settings.voiceEnabled}
        raceDark={settings.raceDark || resolvedDark}
        onToggleVoice={() => patchSettings({ voiceEnabled: !settings.voiceEnabled })}
        onToggleDark={() => patchSettings({ raceDark: !(settings.raceDark || resolvedDark), theme: (settings.raceDark || resolvedDark) ? "light" : "dark" })}
        onFinish={finish}
      />
    );
  }

  const page = screen === "bench" ? "settings" : screen === "race" || screen === "after" ? undefined : screen;
  return (
    <Shell page={page} onNavigate={setScreen} theme={theme} resolvedDark={resolvedDark} onThemeChange={(next) => patchSettings({ theme: next })}>
      {journalError && <Alert variant="destructive" className="mb-4"><AlertDescription>{t("Could not save the race report to the local history.")}</AlertDescription></Alert>}
      <div hidden={screen !== "before"} className="page-enter">
        <Before key={settings.activitiesDir} profile={profile} weightKg={settings.weightKg} recentKm={settings.recentKm} autoStartRace={settings.autoStartRace} onStart={start} onProfile={() => setScreen("profile")} />
      </div>
      {(screen === "settings" || screen === "bench") && (
        <div hidden={screen !== "settings"} className="page-enter">
          <SettingsScreen
            settings={settings}
            onSaved={onSaved}
            onProfileReload={loadProfile}
            onDiagnostic={() => setScreen("bench")}
            onRunSetup={() => setScreen("setup")}
            strava={strava}
            onStravaChange={setStrava}
          />
        </div>
      )}
      {screen === "bench" && <div className="page-enter"><Bench onBack={() => setScreen("settings")} /></div>}
      {screen === "after" && engine && (
        <div className="page-enter">
          <After engine={engine} onNew={() => setScreen("before")} onJournal={() => setScreen("journal")} save={() => saveRace(engine)} />
        </div>
      )}
      {screen === "journal" && (
        <div className="page-enter">
          <Journal
            version={journalVersion}
            onNew={() => setScreen("before")}
            onDeleted={(date) => {
              if (finished.current && new Date(finished.current.startedAt).toISOString() === date) {
                finished.current = undefined;
              }
            }}
          />
        </div>
      )}
      {screen === "profile" && (
        <div className="page-enter">
          <Profile
            profile={profile}
            weightKg={settings.weightKg}
            strava={strava}
            onStravaChange={setStrava}
            onProfileReload={loadProfile}
            onSettings={() => setScreen("settings")}
          />
        </div>
      )}
    </Shell>
  );
}

/** Distance of the last 7 days, only when Strava was read recently enough for it to still be true. */
function recentWeekKm(strava: StravaStatusMessage | undefined): number | undefined {
  if (!strava?.connected || strava.lastSyncMs === undefined) return undefined;
  return Date.now() - strava.lastSyncMs < 2 * 86_400_000 ? strava.weekKm : undefined;
}
