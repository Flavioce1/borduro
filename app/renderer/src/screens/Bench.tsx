import { useEffect, useRef, useState } from "react";
import { LiveReadings, type Metric, type Reading } from "../../../../src/sensors/liveReadings";
import { estimateRemaining } from "../../../../src/race/gameProgress";
import type { BleDeviceChoice, GameProgressMessage } from "../../../shared/api";
import { connectSensor, type SensorHandle, type SensorKind } from "../ble/sensors";
import { clock, fmtDuration, fmtInt, fmtKm, parsePositive } from "../format";

/**
 * Phase 0 : banc d'essai. Verifie trois risques techniques avant de construire le coach :
 * 1. les capteurs se lisent en Bluetooth depuis Electron ;
 * 2. cette lecture cohabite avec Zwift ;
 * 3. la distance restante peut etre suivie (saisie au depart + fichier de sortie de Zwift).
 */

type SensorState = { handle?: SensorHandle; state: "idle" | "searching" | "connected" | "reconnecting" | "lost" };
type LogLine = { at: number; text: string };

export function Bench() {
  const readings = useRef(new LiveReadings());
  const counts = useRef<Record<Metric, number[]>>({ power: [], hr: [], cadence: [] });
  const [now, setNow] = useState(Date.now());
  const [sensors, setSensors] = useState<Record<SensorKind, SensorState>>({
    power: { state: "idle" },
    hr: { state: "idle" },
  });
  const [devices, setDevices] = useState<BleDeviceChoice[] | undefined>();
  const [log, setLog] = useState<LogLine[]>([]);
  const [onTop, setOnTop] = useState(false);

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

  useEffect(() => window.coach.onBleDevices(setDevices), []);
  useEffect(
    () =>
      window.coach.onGameProgress((m) => {
        setGame(m);
        if (m.writeIntervalS !== undefined) setIntervals((xs) => [...xs, m.writeIntervalS as number].slice(-50));
        if (m.error) addLog(`Fichier Zwift illisible a cet instant (ecriture en cours ?)`);
      }),
    [],
  );

  const connect = async (kind: SensorKind) => {
    setSensors((s) => ({ ...s, [kind]: { state: "searching" } }));
    try {
      const handle = await connectSensor(kind, {
        onValue: (metric, value) => {
          readings.current.set(metric, value, Date.now());
          counts.current[metric].push(Date.now());
        },
        onLog: addLog,
        onState: (state) => setSensors((s) => ({ ...s, [kind]: { ...s[kind], state } })),
      });
      setSensors((s) => ({ ...s, [kind]: { handle, state: "connected" } }));
    } catch (e) {
      addLog(`Connexion impossible : ${e instanceof Error ? e.message : String(e)}`);
      setSensors((s) => ({ ...s, [kind]: { state: "idle" } }));
    } finally {
      setDevices(undefined);
    }
  };

  const disconnect = (kind: SensorKind) => {
    sensors[kind].handle?.disconnect();
    setSensors((s) => ({ ...s, [kind]: { state: "idle" } }));
    addLog(`${kind === "power" ? "Puissance" : "Cardio"} : deconnecte`);
  };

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

  const snap = readings.current.snapshot(now);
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
    addLog(`Depart donne a ${fmtKm(covered)} km du compteur Zwift`);
  };

  return (
    <main className="flex min-h-full flex-col">
      <header className="flex items-center justify-between border-b border-rule px-4 py-3">
        <span className="label">Banc d'essai capteurs</span>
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

      <section className="border-b border-rule" aria-label="Capteurs">
        <SensorRow title="Home-trainer ou capteur de puissance" kind="power" s={sensors.power} onConnect={connect} onDisconnect={disconnect} />
        <SensorRow title="Ceinture cardio" kind="hr" s={sensors.hr} onConnect={connect} onDisconnect={disconnect} />
        {devices && <DeviceChooser devices={devices} />}
      </section>

      <section className="flex flex-col gap-3 border-b border-rule px-4 py-4" aria-label="Course">
        <label className="flex items-center justify-between gap-3">
          <span className="label">Distance de la course</span>
          <span className="flex items-baseline gap-1">
            <input
              inputMode="decimal"
              value={raceKmText}
              onChange={(e) => setRaceKmText(e.target.value)}
              placeholder="42,5"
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
          <span className="figure text-figure-m">
            {remaining ? `${fmtKm(remaining.remainingM)} km` : "—"}
          </span>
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
          {log.length === 0 && <li className="text-ink-3">Rien pour l'instant.</li>}
          {log.map((l, i) => (
            <li key={`${l.at}-${i}`} className="flex gap-3">
              <span className="figure text-ink-3">{clock(l.at)}</span>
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

function SensorRow(props: {
  title: string;
  kind: SensorKind;
  s: SensorState;
  onConnect: (k: SensorKind) => void;
  onDisconnect: (k: SensorKind) => void;
}) {
  const { s } = props;
  const stateText = {
    idle: "non connecté",
    searching: "recherche…",
    connected: `${s.handle?.name ?? ""} · connecté`,
    reconnecting: `${s.handle?.name ?? ""} · reconnexion…`,
    lost: `${s.handle?.name ?? ""} · perdu`,
  }[s.state];
  const busy = s.state === "searching";
  const linked = s.state !== "idle" && s.state !== "searching";
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 not-last:border-b not-last:border-rule">
      <div className="flex min-w-0 flex-col">
        <span>{props.title}</span>
        <span className="truncate text-ink-3">{stateText}</span>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => (linked ? props.onDisconnect(props.kind) : props.onConnect(props.kind))}
        className="label shrink-0 cursor-pointer rounded-hair border border-ink-2 px-3 py-2 text-ink hover:bg-band disabled:cursor-wait disabled:text-ink-3"
      >
        {linked ? "Déconnecter" : "Connecter"}
      </button>
    </div>
  );
}

function DeviceChooser({ devices }: { devices: BleDeviceChoice[] }) {
  return (
    <div className="border-t border-rule bg-band px-4 py-3" role="listbox" aria-label="Capteurs trouvés">
      <div className="mb-2 flex items-center justify-between">
        <span className="label">Capteurs trouvés</span>
        <button type="button" className="label cursor-pointer text-ink-2 hover:text-ink" onClick={() => window.coach.chooseBleDevice("")}>
          Annuler
        </button>
      </div>
      {devices.length === 0 && <p className="text-ink-3">Recherche… réveille le capteur en pédalant.</p>}
      <ul className="flex flex-col">
        {devices.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              role="option"
              aria-selected={false}
              onClick={() => window.coach.chooseBleDevice(d.id)}
              className="w-full cursor-pointer border-b border-rule py-2 text-left hover:text-ink-2"
            >
              {d.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
