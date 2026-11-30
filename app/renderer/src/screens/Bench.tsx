import { useEffect, useRef, useState } from "react";
import { estimateRemaining } from "../../../../src/race/gameProgress";
import type { Metric, Reading } from "../../../../src/sensors/liveReadings";
import type { GameProgressMessage } from "../../../shared/api";
import { SensorPanel, useLinks } from "../components/Sensors";
import { clock, fmtDuration, fmtInt, fmtKm, parsePositive } from "../format";
import { liveReadings, onValue, sensorLog } from "../race/liveSensors";

/**
 * Phase 0 : banc d'essai. Verifie trois risques techniques avant de construire le coach :
 * 1. les capteurs se lisent en Bluetooth depuis Electron ;
 * 2. cette lecture cohabite avec Zwift ;
 * 3. la distance restante peut etre suivie (saisie au depart + fichier de sortie de Zwift).
 */

type LogLine = { at: number; text: string };

export function Bench({ onBack }: { onBack: () => void }) {
  const counts = useRef<Record<Metric, number[]>>({ power: [], hr: [], cadence: [] });
  const [now, setNow] = useState(Date.now());
  const [log, setLog] = useState<LogLine[]>([]);
  const [onTop, setOnTop] = useState(false);
  useLinks();

  const [raceKmText, setRaceKmText] = useState("");
  const [game, setGame] = useState<GameProgressMessage | undefined>();
  const [intervals, setIntervals] = useState<number[]>([]);
  const [startDistanceM, setStartDistanceM] = useState<number | undefined>();

  const addLog = (text: string) => setLog((l) => [{ at: Date.now(), text }, ...l].slice(0, 40));

  // Rafraichit l'affichage 4 fois par seconde (les ages et etats changent meme sans nouvelle mesure).
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);
  useEffect(() => onValue((metric) => counts.current[metric].push(Date.now())), []);
  useEffect(
    () =>
      window.coach.onGameProgress((m) => {
        setGame(m);
        if (m.writeIntervalS !== undefined) setIntervals((xs) => [...xs, m.writeIntervalS as number].slice(-50));
        if (m.error) addLog("Fichier Zwift illisible à cet instant (écriture en cours ?)");
      }),
    [],
  );

  const toggleOnTop = () => {
    window.coach.setAlwaysOnTop(!onTop);
    setOnTop(!onTop);
  };

  /** Nombre de mesures recues sur les 10 dernieres secondes, ramene a la seconde. */
  const rate = (metric: Metric) => {
    const recent = counts.current[metric].filter((t) => now - t < 10_000);
    counts.current[metric] = recent;
    return recent.length / 10;
  };

  const snap = liveReadings.snapshot(now);
  const raceM = (parsePositive(raceKmText) ?? 0) * 1000;
  const progress = game?.progress;
  const remaining =
    progress && raceM > 0 && startDistanceM !== undefined
      ? estimateRemaining(raceM, startDistanceM, progress, now)
      : undefined;
  const sorted = [...intervals].sort((a, b) => a - b);
  const medianInterval = sorted.length ? sorted[Math.floor(sorted.length / 2)] : undefined;

  const markStart = () => {
    if (!progress) return;
    const lagS = Math.max(0, (Date.now() - progress.lastSampleMs) / 1000);
    const covered = progress.distanceM + (progress.speedKmh / 3.6) * lagS;
    setStartDistanceM(covered);
    addLog(`Départ donné à ${fmtKm(covered)} km du compteur Zwift`);
  };

  const allLog = [...log, ...sensorLog.map((text) => ({ at: 0, text }))];

  return (
    <main className="flex min-h-full flex-col">
      <header className="flex items-center justify-between border-b border-rule px-4 py-3">
        <button type="button" onClick={onBack} className="label cursor-pointer hover:text-ink">
          ← Diagnostic des capteurs
        </button>
        <button
          type="button"
          aria-pressed={onTop}
          onClick={toggleOnTop}
          className="label cursor-pointer rounded-hair border border-rule px-2 py-1 hover:border-ink-2"
        >
          {onTop ? "Toujours visible : oui" : "Toujours visible : non"}
        </button>
      </header>

      <section className="border-b border-rule px-4 pt-4 pb-3" aria-label="Puissance">
        <Figure label="Puissance" unit="W" reading={snap.power} rate={rate("power")} size="l" />
      </section>
      <section className="grid grid-cols-2 border-b border-rule">
        <div className="border-r border-rule px-4 py-3">
          <Figure label="Cardio" unit="bpm" reading={snap.hr} rate={rate("hr")} size="m" />
        </div>
        <div className="px-4 py-3">
          <Figure label="Cadence" unit="tr/min" reading={snap.cadence} rate={rate("cadence")} size="m" />
        </div>
      </section>

      <section aria-label="Capteurs">
        <SensorPanel />
      </section>

      <section className="flex flex-col gap-3 border-b border-rule px-4 py-4" aria-label="Course">
        <label className="flex items-center justify-between gap-3">
          <span className="label">Distance de la course</span>
          <span className="flex items-baseline gap-1">
            <input
              inputMode="decimal"
              value={raceKmText}
              onChange={(e) => setRaceKmText(e.target.value)}
              placeholder="—"
              className="figure w-20 rounded-hair border border-rule bg-band px-2 py-1 text-right text-figure-s text-ink placeholder:text-ink-3"
            />
            <span className="text-ink-2">km</span>
          </span>
        </label>
        <button
          type="button"
          onClick={markStart}
          disabled={!progress || raceM <= 0}
          className="figure cursor-pointer rounded-hair bg-ink px-3 py-2 text-lead text-ground uppercase disabled:cursor-not-allowed disabled:bg-band disabled:text-ink-3"
        >
          Départ donné
        </button>
        <div className="flex items-baseline justify-between">
          <span className="label">Restant</span>
          <span className="figure text-figure-m">{remaining ? `${fmtKm(remaining.remainingM)} km` : "—"}</span>
        </div>
        <p className="text-ink-3">
          {!game
            ? "Fichier de sortie Zwift pas encore vu : lance une sortie dans Zwift."
            : !progress
              ? "Fichier Zwift trouvé, sans distance pour l'instant."
              : now - progress.lastSampleMs > 10 * 60_000
                ? `Pas de sortie Zwift en cours (dernier fichier : ${new Date(progress.lastSampleMs).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}).`
                : `Compteur Zwift ${fmtKm(progress.distanceM)} km à ${fmtInt(progress.speedKmh)} km/h · mesure d'il y a ${fmtDuration(
                    (now - progress.lastSampleMs) / 1000,
                  )}${medianInterval !== undefined ? ` · écrit toutes les ${fmtDuration(medianInterval)} environ` : ""}`}
        </p>
      </section>

      <section className="flex-1 px-4 py-3" aria-label="Journal">
        <h2 className="label mb-2">Journal</h2>
        <ol className="flex flex-col gap-1 text-ink-2">
          {allLog.length === 0 && <li className="text-ink-3">Rien pour l'instant.</li>}
          {allLog.map((l, i) => (
            <li key={`${l.at}-${i}`} className="flex gap-3">
              {l.at > 0 && <span className="figure text-ink-3">{clock(l.at)}</span>}
              <span>{l.text}</span>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

function Figure(props: { label: string; unit: string; reading: Reading; rate: number; size: "l" | "m" }) {
  const { reading } = props;
  const status =
    reading.status === "ok"
      ? `${props.rate.toFixed(1).replace(".", ",")} mesure/s`
      : reading.status === "missing"
        ? "pas de signal"
        : reading.status === "stale"
          ? `perdu depuis ${fmtDuration((reading.ageMs ?? 0) / 1000)}`
          : `valeur rejetée : ${fmtInt(reading.lastRaw ?? 0)}`;
  return (
    <div className="flex flex-col gap-1">
      <span className="label">{props.label}</span>
      <span className="flex items-baseline gap-2">
        <span className={`figure ${props.size === "l" ? "text-figure-l" : "text-figure-m"}`}>
          {reading.value !== undefined ? fmtInt(reading.value) : "—"}
        </span>
        <span className="text-ink-2">{props.unit}</span>
      </span>
      <span className={reading.status === "ok" ? "text-ink-3" : "text-ink"}>{status}</span>
    </div>
  );
}
