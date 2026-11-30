import { useEffect, useReducer, useState } from "react";
import type { ProfileMessage } from "../../shared/api";
import { pushRecentKm, type Settings } from "../../shared/settings";
import { RaceEngine, type RaceSource } from "./race/engine";
import { After } from "./screens/After";
import { Before } from "./screens/Before";
import { Bench } from "./screens/Bench";
import { Race } from "./screens/Race";
import { SettingsScreen } from "./screens/SettingsScreen";
import { Setup } from "./screens/Setup";

type Screen = "setup" | "before" | "race" | "after" | "bench" | "settings";

export function App() {
  const [screen, setScreen] = useState<Screen>("before");
  const [settings, setSettings] = useState<Settings | undefined>();
  const [profile, setProfile] = useState<ProfileMessage | undefined>();
  const [engine, setEngine] = useState<RaceEngine | undefined>();
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  const loadProfile = () => {
    setProfile(undefined);
    void window.coach.getProfile().then(setProfile);
  };

  useEffect(() => {
    void window.coach.getSettings().then((s) => {
      setSettings(s);
      if (s.setupDone) loadProfile();
      else setScreen("setup");
    });
  }, []);

  const start = (source: RaceSource, raceDistanceM: number) => {
    if (!profile?.ok || !settings) return;
    if (source.kind === "sensors") {
      void window.coach
        .setSettings({ recentKm: pushRecentKm(settings.recentKm, raceDistanceM / 1000) })
        .then(setSettings);
    }
    const e = new RaceEngine(profile.model, raceDistanceM, source, refresh, settings.attackDeltaW);
    e.start();
    setEngine(e);
    window.coach.setWindowMode("race");
    setScreen("race");
  };

  const finish = () => {
    engine?.stop();
    if (engine) void window.coach.saveRace(engine.journal());
    window.coach.setWindowMode("normal");
    setScreen("after");
  };

  // Apres l'installation ou les reglages, le profil peut avoir change (dossier, marge) : on le relit.
  const backWith = (s: Settings) => {
    setSettings(s);
    loadProfile();
    setScreen("before");
  };

  if (!settings) return null;
  if (screen === "setup") return <Setup settings={settings} onDone={backWith} />;
  if (screen === "settings") {
    return <SettingsScreen settings={settings} onBack={backWith} onDiagnostic={() => setScreen("bench")} />;
  }
  if (screen === "bench") return <Bench onBack={() => setScreen("settings")} />;
  if (screen === "race" && engine) return <Race engine={engine} onFinish={finish} />;
  if (screen === "after" && engine) return <After engine={engine} onNew={() => setScreen("before")} />;
  return (
    <Before
      profile={profile}
      recentKm={settings.recentKm}
      onStart={start}
      onSettings={() => setScreen("settings")}
    />
  );
}
