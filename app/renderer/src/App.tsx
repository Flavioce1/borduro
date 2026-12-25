import { useEffect, useLayoutEffect, useReducer, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { CriticalPowerModel } from "../../../src/engine/criticalPower";
import type { PendingRace, ProfileMessage, RestoreMessage, ResumeMessage, RideMode, StravaStatusMessage } from "../../shared/api";
import { setLanguage, t } from "../../shared/i18n";
import { pushRecentKm, type Settings, type ThemeMode } from "../../shared/settings";
import { Shell, type Page } from "./components/Shell";
import { useMessage } from "./lib/message";
import { crossFade } from "./lib/motion";
import { goToScreenStart } from "./lib/screenStart";
import { demoRace } from "../../../src/demo/demoRace";
import { RaceEngine, tourSource, type RaceSource } from "./race/engine";
import { followScreenCapture } from "./race/screenCapture";
import { setPreferredVoice } from "./race/speech";
import { After, raceDate } from "./screens/After";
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
  /** The race left by the last session: offered to resume, or saved in the history (see src/race/resume.ts). */
  const [pending, setPending] = useState<PendingRace>();
  /** Looked for on the disk, found or not: until then, the page of a race that crashed could start another over it. */
  const [pendingRead, setPendingRead] = useState(false);
  /** What went wrong with that race, for the rider. */
  const [pendingError, setPendingError] = useMessage();
  const [resuming, setResuming] = useState(false);
  /** A race to open straight away in the history. */
  const [journalFocus, setJournalFocus] = useState<string>();
  const [systemDark, setSystemDark] = useState(() =>
    typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches,
  );
  const finished = useRef<RaceEngine>(undefined);
  /** When the last race of this session ended (see the automatic start in Before). */
  const [lastRaceEndMs, setLastRaceEndMs] = useState<number>();
  /** The settings form holds unsaved changes; where the rider wanted to go when they were found. */
  const settingsDirty = useRef(false);
  const [leavingTo, setLeavingTo] = useState<Screen>();
  /** The backup just restored, told in the settings until the rider leaves them. */
  const [restored, setRestored] = useState<RestoreMessage>();
  /** Raised when a backup replaces the settings: the form opens again with them. */
  const [settingsVersion, reopenSettings] = useReducer((version: number) => version + 1, 0);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // The language is module state read by t(): set it before any child renders.
  const language = settings?.language ?? window.coach.language;
  setLanguage(language);
  setPreferredVoice(settings?.voiceName ?? "");
  // Interface sounds follow the settings too; nothing plays before they are loaded.
  configureSfx({ enabled: settings?.sfxEnabled ?? false, volume: settings?.sfxVolume ?? 0 });
  useEffect(() => installClickSounds(), []);
  // Captures the game's window whenever the main process asks for it, whatever the screen shown.
  useEffect(() => followScreenCapture(), []);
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

  const loadSettings = () => {
    setStartupError(false);
    void window.coach.getSettings().then(
      (loaded) => {
        setSettings(loaded);
        if (loaded.setupDone) loadProfile();
        else setScreen("setup");
      },
      () => setStartupError(true),
    );
  };
  useEffect(loadSettings, []);

  // A new screen takes the keyboard and the screen reader to its title. The setup and the race place their own focus.
  const firstScreen = useRef(true);
  useEffect(() => {
    if (firstScreen.current || screen === "setup" || screen === "race") {
      firstScreen.current = false;
      document.documentElement.scrollTop = 0;
      return;
    }
    goToScreenStart();
  }, [screen]);

  useEffect(() => {
    if (!settings?.setupDone) return;
    return window.coach.onProfileStale(() => loadProfile());
  }, [settings?.setupDone]);

  useEffect(() => {
    if (!settings?.setupDone) return;
    let active = true;
    void window.coach.pendingRace().then(
      (found) => {
        if (!active) return;
        setPending(found);
        setPendingRead(true);
        if (found?.kind === "interrupted") bumpJournal();
      },
      () => { if (active) setPendingRead(true); },
    );
    return () => { active = false; };
  }, [settings?.setupDone]);

  const loadStrava = () => {
    void window.coach.stravaStatus().then(setStrava, () => undefined);
  };
  useEffect(() => {
    if (!settings?.setupDone) return;
    loadStrava();
    return window.coach.onProfileStale(() => loadStrava());
  }, [settings?.setupDone]);

  const clearProgress = (race: RaceEngine) => void window.coach.clearRaceInProgress(race.journal().date).catch(() => undefined);

  /** Saves the journal of a race; resolves true once it is on disk (always false for the demo). */
  const saveRace = (race: RaceEngine): Promise<boolean> => {
    // Nobody rode a demo: it never belongs in the rider's history.
    if (race.source.kind === "demo") return Promise.resolve(false);
    const id = ++journalRequest.current;
    return window.coach.saveRace(race.journal()).then(
      () => {
        // The race in progress goes once its journal is on disk; until then it stays, to be resumed or saved later.
        if (finished.current === race) clearProgress(race);
        if (id === journalRequest.current) {
          setJournalError(false);
          bumpJournal();
        }
        return true;
      },
      () => {
        if (id === journalRequest.current) setJournalError(true);
        return false;
      },
    );
  };

  const start = (source: RaceSource, raceDistanceM: number, mode: RideMode = "race") => {
    if (!profile?.ok || !settings) return;
    if (source.kind === "sensors" && mode === "race") {
      void window.coach
        .setSettings({ recentKm: pushRecentKm(settings.recentKm, raceDistanceM / 1000) })
        .then(setSettings, () => undefined);
    }
    // A race left by the last session and not settled is saved to the journal by the main process before the new one
    // overwrites it (see RaceInProgressStore).
    if (pending) {
      setPending(undefined);
      setTimeout(bumpJournal, 1000);
    }
    launch(source, raceDistanceM, mode, profile.model);
  };

  /** Starts the race engine and the race window, for a new race or one resumed after a restart. */
  const launch = (source: RaceSource, raceDistanceM: number, mode: RideMode, model: CriticalPowerModel, resume?: ResumeMessage) => {
    if (!profile?.ok || !settings) return;
    const race = new RaceEngine(
      model,
      raceDistanceM,
      source,
      () => {
        refresh();
        if (finished.current === race) void saveRace(race);
      },
      settings.attackDeltaW,
      settings.weightKg,
      profile.rider,
      mode,
      settings.alertsEnabled,
      resume,
      settings.aiMode !== "none",
    );
    race.start();
    playSfx("countdown");
    setEngine(race);
    window.coach.setWindowMode("race");
    setScreen("race");
  };

  /**
   * The demo: a made-up rider in a made-up race, for someone without a home trainer. Nothing of the real rider goes in
   * (profile, weight, settings of the race) and nothing comes out: a race waiting to be resumed is left as it is.
   */
  const startDemo = () => {
    engine?.stop();
    const tour = demoRace();
    const demo = new RaceEngine(tour.model, tour.distanceM, tourSource(tour), refresh, undefined, tour.weightKg, tour.rider, "race", true, undefined, settings?.aiMode !== "none");
    demo.start();
    playSfx("countdown");
    setEngine(demo);
    window.coach.setWindowMode("race");
    setScreen("race");
  };

  /** Resumes the race left by the last session, with its reserve replayed from the game's ride file when it can be. */
  const resume = async () => {
    if (!profile?.ok || !settings || pending?.kind !== "resumable" || resuming) return;
    setResuming(true);
    setPendingError();
    try {
      const message = await window.coach.resumeRace();
      if (!message) throw new Error("No race in progress");
      const saved = message.state.resume;
      let source: RaceSource;
      if (saved.source.kind === "demo") {
        const ride = await window.coach.demoRide();
        if (!ride || ride.file !== saved.source.file) throw new Error("Demo ride missing");
        source = { kind: "demo", file: ride.file, samples: ride.samples, speed: saved.source.speed };
      } else {
        source = { kind: "sensors", ...(saved.source.fromRideStart && { fromRideStart: true }) };
      }
      setPending(undefined);
      launch(source, saved.raceDistanceM, saved.mode, saved.model, message);
    } catch {
      setPendingError(pending.mode === "ride" ? t("Could not resume the ride.") : t("Could not resume the race."));
    } finally {
      setResuming(false);
    }
  };

  /** Ends the race left by the last session without resuming it: saved as finished (then shown), or discarded. */
  const endPending = async (action: "save" | "discard") => {
    try {
      const journal = await window.coach.endPendingRace(action);
      setPending(undefined);
      setPendingError();
      if (journal) {
        bumpJournal();
        setJournalFocus(journal.date);
        setScreen("journal");
      }
    } catch {
      setPendingError(action === "save" ? t("Could not save the race report to the local history.") : t("Could not delete this race."));
    }
  };

  /** Leaves the current screen, unless the settings form has changes to save first: it then asks what to do. */
  const go = (next: Screen) => {
    if (screen === "settings" && next !== "settings" && next !== "bench" && settingsDirty.current) {
      setLeavingTo(next);
      return;
    }
    setLeavingTo(undefined);
    setRestored(undefined);
    setScreen(next);
  };
  const navigate = (page: Page) => {
    setJournalFocus(undefined);
    go(page);
  };

  const finish = () => {
    if (!engine) return;
    if (engine.isTour) {
      engine.stop();
      playSfx("finish");
      window.coach.setWindowMode("normal");
      setScreen("after");
      return;
    }
    finished.current = engine;
    setLastRaceEndMs(Date.now());
    engine.stop();
    if (engine.source.kind === "demo") clearProgress(engine);
    else void saveRace(engine);
    playSfx("finish");
    window.coach.setWindowMode("normal");
    setScreen("after");
  };

  const onSaved = (updated: Settings) => {
    if (
      settings?.activitiesDir !== updated.activitiesDir ||
      settings?.safety !== updated.safety ||
      settings?.profileDays !== updated.profileDays ||
      settings?.typedBests?.typedAtMs !== updated.typedBests?.typedAtMs ||
      settings?.language !== updated.language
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
    return <Shell theme={theme} resolvedDark={resolvedDark}>
      {startupError ? (
        <div className="grid justify-items-start gap-3" role="alert">
          <p>{t("Could not load settings.")}</p>
          <Button type="button" variant="outline" onClick={loadSettings}>{t("Try again")}</Button>
        </div>
      ) : <p role="status">{t("Loading Borduro…")}</p>}
    </Shell>;
  }
  if (screen === "setup") {
    return (
      <Shell theme={theme} resolvedDark={resolvedDark} onThemeChange={(next) => patchSettings({ theme: next })}>
        <SetupWizard
          settings={settings}
          onDemo={startDemo}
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
        onToggleDark={() => patchSettings(
          // Light in the race needs a light app; dark in the race alone leaves the app's theme as it is.
          settings.raceDark || resolvedDark ? { raceDark: false, ...(resolvedDark && { theme: "light" as const }) } : { raceDark: true },
        )}
        onFinish={finish}
      />
    );
  }

  const page = screen === "bench" ? "settings" : screen === "race" || screen === "after" ? undefined : screen;
  return (
    // Before the setup is done, the review of the demo only leads back to it.
    <Shell page={page} onNavigate={settings.setupDone ? navigate : undefined} theme={theme} resolvedDark={resolvedDark} onThemeChange={(next) => patchSettings({ theme: next })}>
      {journalError && <Alert variant="destructive" className="mb-4"><AlertDescription className="gap-2">
        <p>{t("Could not save the race report to the local history.")} {t("Check the free space on the disk, then try again.")}</p>
        {finished.current && <Button type="button" variant="outline" size="sm" onClick={() => finished.current && void saveRace(finished.current)}>{t("Try again")}</Button>}
      </AlertDescription></Alert>}
      {pending?.kind === "interrupted" && screen === "before" && (
        <Alert className="mb-4" data-testid="race-interrupted">
          <AlertDescription className="gap-2">
            <p>
              {pending.journal.mode === "ride"
                ? t("The ride of {date} stopped when Borduro closed. It is saved in the history as interrupted.", { date: raceDate(pending.journal) })
                : pending.journal.interrupted
                  ? t("The race of {date} stopped when Borduro closed. It is saved in the history as interrupted.", { date: raceDate(pending.journal) })
                  : t("The race of {date} is saved in the history.", { date: raceDate(pending.journal) })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => {
                setJournalFocus(pending.journal.date);
                setPending(undefined);
                setScreen("journal");
              }}>{t("Review it")}</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setPending(undefined)}>{t("Dismiss")}</Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      <div hidden={screen !== "before"} className="page-enter">
        <Before
          key={settings.activitiesDir}
          profile={profile}
          weightKg={settings.weightKg}
          recentKm={settings.recentKm}
          // Never over a form being filled in or the report of the race just ended, nor before knowing whether a race waits.
          autoStartRace={settings.autoStartRace && pendingRead && (screen === "before" || screen === "profile" || screen === "journal")}
          readScreen={settings.readGameScreen}
          onReadScreen={() => patchSettings({ readGameScreen: true })}
          lastRaceEndMs={lastRaceEndMs}
          mode={settings.startMode}
          onModeChange={(startMode) => patchSettings({ startMode })}
          onStart={start}
          onDemo={startDemo}
          onProfile={() => setScreen("profile")}
          onSettings={() => setScreen("settings")}
          inProgress={pending?.kind === "resumable" ? {
            race: pending,
            resuming,
            error: pendingError,
            onResume: () => void resume(),
            onSave: () => void endPending("save"),
            onDiscard: () => void endPending("discard"),
          } : undefined}
        />
      </div>
      {(screen === "settings" || screen === "bench") && (
        <div hidden={screen !== "settings"} className="page-enter">
          <SettingsScreen
            key={settingsVersion}
            settings={settings}
            onSaved={onSaved}
            onProfileReload={loadProfile}
            onDiagnostic={() => setScreen("bench")}
            onRunSetup={() => go("setup")}
            onDirtyChange={(dirty) => (settingsDirty.current = dirty)}
            leaving={leavingTo !== undefined}
            onLeave={(leave) => {
              if (leave && leavingTo) setScreen(leavingTo);
              setLeavingTo(undefined);
            }}
            strava={strava}
            onStravaChange={setStrava}
            restored={restored}
            onRestored={(result) => {
              setSettings(result.settings);
              setRestored(result);
              reopenSettings();
              loadProfile();
              bumpJournal();
            }}
          />
        </div>
      )}
      {screen === "bench" && <div className="page-enter"><Bench onBack={() => setScreen("settings")} /></div>}
      {screen === "after" && engine && (
        <div className="page-enter">
          <After engine={engine} onDemo={startDemo} onNew={() => setScreen(settings.setupDone ? "before" : "setup")} onJournal={() => navigate("journal")} save={() => void saveRace(engine)} />
        </div>
      )}
      {screen === "journal" && (
        <div className="page-enter">
          <Journal
            key={journalFocus ?? "history"}
            version={journalVersion}
            focusDate={journalFocus}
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
