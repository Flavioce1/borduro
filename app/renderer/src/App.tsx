import { useEffect, useReducer, useState } from "react";
import type { ProfileMessage } from "../../shared/api";
import { RaceEngine, type RaceSource } from "./race/engine";
import { After } from "./screens/After";
import { Before } from "./screens/Before";
import { Bench } from "./screens/Bench";
import { Race } from "./screens/Race";

type Screen = "before" | "race" | "after" | "bench";

export function App() {
  const [screen, setScreen] = useState<Screen>("before");
  const [profile, setProfile] = useState<ProfileMessage | undefined>();
  const [engine, setEngine] = useState<RaceEngine | undefined>();
  const [, refresh] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    void window.coach.getProfile().then(setProfile);
  }, []);

  const start = (source: RaceSource, raceDistanceM: number) => {
    if (!profile?.ok) return;
    const e = new RaceEngine(profile.model, raceDistanceM, source, refresh);
    e.start();
    setEngine(e);
    window.coach.setWindowMode("race");
    setScreen("race");
  };

  const finish = () => {
    engine?.stop();
    window.coach.setWindowMode("normal");
    setScreen("after");
  };

  if (screen === "bench") return <Bench onBack={() => setScreen("before")} />;
  if (screen === "race" && engine) return <Race engine={engine} onFinish={finish} />;
  if (screen === "after" && engine) return <After engine={engine} onNew={() => setScreen("before")} />;
  return <Before profile={profile} onStart={start} onBench={() => setScreen("bench")} />;
}
