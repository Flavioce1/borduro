import { useEffect, useState } from "react";
import type { Sample } from "../../../../src/types";
import type { ProfileMessage } from "../../../shared/api";
import { Header, PrimaryButton } from "../components/Field";
import { SensorPanel, useLinks } from "../components/Sensors";
import { fmtInt, fmtKm, parsePositive } from "../format";
import type { RaceSource } from "../race/engine";

/**
 * Avant la course. Une seule priorite : arriver au depart en trois gestes.
 * 1. capteurs connectes (un clic, ils sont retenus) ; 2. distance (une touche) ; 3. Depart.
 * Le profil est rappele en une ligne ; le rejeu (test sans Zwift) est range en bas.
 */
export function Before(props: {
  profile: ProfileMessage | undefined;
  recentKm: number[];
  onStart: (source: RaceSource, raceDistanceM: number) => void;
  onSettings: () => void;
}) {
  const links = useLinks();
  const [mode, setMode] = useState<"sensors" | "replay">("sensors");
  const [kmText, setKmText] = useState(props.recentKm[0] !== undefined ? fmtKm(props.recentKm[0] * 1000) : "");
  const [showRecords, setShowRecords] = useState(false);
  const [replay, setReplay] = useState<{ file: string; samples: Sample[] } | undefined>();
  const [speed, setSpeed] = useState(10);

  const raceM = (parsePositive(kmText) ?? 0) * 1000;
  const p = props.profile;
  const sourceReady = mode === "sensors" ? links.power.state === "connected" : replay !== undefined;
  const ready = p?.ok === true && raceM > 0 && sourceReady;

  const missing =
    p === undefined
      ? "Lecture de tes sorties…"
      : !p.ok
        ? "Profil indisponible : vérifie le dossier des sorties dans les réglages."
        : !sourceReady
          ? mode === "sensors"
            ? "Connecte ton home-trainer."
            : "Choisis une sortie à rejouer."
          : raceM <= 0
            ? "Indique la distance de la course."
            : "";

  const start = () => {
    if (!ready) return;
    const source: RaceSource =
      mode === "sensors" ? { kind: "sensors" } : { kind: "replay", file: replay?.file ?? "", samples: replay?.samples ?? [], speed };
    props.onStart(source, raceM);
  };

  return (
    <main className="flex min-h-full flex-col">
      <Header
        title="Avant la course"
        right={
          <button type="button" onClick={props.onSettings} className="label cursor-pointer hover:text-ink">
            Réglages
          </button>
        }
      />

      <section className="border-b border-rule px-4 py-3" aria-label="Profil">
        {!p && <p className="text-ink-3">Lecture de tes sorties Zwift…</p>}
        {p?.ok === false && <p>Profil impossible : {p.error}</p>}
        {p?.ok && (
          <>
            <button
              type="button"
              aria-expanded={showRecords}
              onClick={() => setShowRecords(!showRecords)}
              className="flex w-full cursor-pointer items-baseline justify-between gap-3 text-left"
            >
              <span className="flex items-baseline gap-2">
                <span className="label">Profil</span>
                <span className="figure text-lead">
                  {fmtInt(p.model.cp)} W · {(p.model.wPrime / 1000).toFixed(1).replace(".", ",")} kJ
                </span>
              </span>
              <span className="label text-ink-3">{showRecords ? "Masquer" : "Détails"}</span>
            </button>
            {showRecords && (
              <div className="mt-3 flex flex-col gap-3">
                <p className="text-ink-2">
                  Puissance critique {fmtInt(p.model.cp)} W (tenable longtemps), réserve W'{" "}
                  {(p.model.wPrime / 1000).toFixed(1).replace(".", ",")} kJ au-dessus. Calculées sur {p.rides} sorties,{" "}
                  {Math.round((1 - p.safety) * 100)} % sous tes records :
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {p.curve.map((c) => (
                    <div key={c.windowS} className="flex flex-col">
                      <span className="label">{c.windowS < 60 ? `${c.windowS} s` : `${c.windowS / 60} min`}</span>
                      <span className="figure text-lead">{fmtInt(c.watts)} W</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {mode === "sensors" ? (
        <Step n={1} title="Capteurs" done={links.power.state === "connected"}>
          <div className="-mx-4 -mb-4 border-t border-rule">
            <SensorPanel />
          </div>
        </Step>
      ) : (
        <Step n={1} title="Sortie à rejouer" done={replay !== undefined}>
          <ReplayPicker
            onPick={(r) => {
              setReplay(r);
              const last = r?.samples[r.samples.length - 1];
              if (last?.distanceM) setKmText(fmtKm(last.distanceM));
            }}
            speed={speed}
            onSpeed={setSpeed}
          />
        </Step>
      )}

      <Step n={2} title="Distance de la course" done={raceM > 0}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-baseline gap-1">
            <input
              inputMode="decimal"
              aria-label="Distance de la course en kilomètres"
              value={kmText}
              onChange={(e) => setKmText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && start()}
              placeholder="—"
              className="figure w-24 rounded-hair border border-rule bg-band px-2 py-1 text-right text-figure-s text-ink placeholder:text-ink-3"
            />
            <span className="text-ink-2">km</span>
          </span>
          {props.recentKm.map((km) => (
            <button
              key={km}
              type="button"
              onClick={() => setKmText(fmtKm(km * 1000))}
              className="figure cursor-pointer rounded-hair border border-rule px-2 py-1 text-ink-2 hover:border-ink-2 hover:text-ink"
            >
              {fmtKm(km * 1000)}
            </button>
          ))}
        </div>
        <p className="text-ink-3">La distance restante suit ensuite le compteur de Zwift.</p>
      </Step>

      <footer className="mt-auto flex flex-col gap-3 px-4 py-4">
        <PrimaryButton onClick={start} disabled={!ready}>
          Départ
        </PrimaryButton>
        <p className="min-h-[22px] text-ink-3" aria-live="polite">
          {missing}
        </p>
        <button
          type="button"
          onClick={() => setMode(mode === "sensors" ? "replay" : "sensors")}
          className="label cursor-pointer self-start text-ink-3 hover:text-ink"
        >
          {mode === "sensors" ? "Essayer sans Zwift : rejouer une sortie" : "← Revenir aux capteurs"}
        </button>
      </footer>
    </main>
  );
}

function Step(props: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-rule px-4 py-4">
      <h2 className="flex items-baseline justify-between">
        <span className="flex items-baseline gap-3">
          <span className="figure text-figure-s text-ink-3">{props.n}</span>
          <span className="figure text-lead uppercase">{props.title}</span>
        </span>
        <span className={`label ${props.done ? "text-ink" : "text-ink-3"}`}>{props.done ? "Prêt" : "À faire"}</span>
      </h2>
      {props.children}
    </section>
  );
}

function ReplayPicker(props: {
  onPick: (r: { file: string; samples: Sample[] } | undefined) => void;
  speed: number;
  onSpeed: (s: number) => void;
}) {
  const [rides, setRides] = useState<{ file: string; sizeKb: number }[]>([]);
  const [file, setFile] = useState("");
  const [info, setInfo] = useState("");

  useEffect(() => {
    void window.coach.listRides().then(setRides);
  }, []);

  const pick = async (f: string) => {
    setFile(f);
    props.onPick(undefined);
    setInfo("");
    if (!f) return;
    setInfo("Lecture…");
    const samples = await window.coach.loadRide(f);
    setInfo(`${Math.round((samples[samples.length - 1]?.t ?? 0) / 60)} min de sortie`);
    props.onPick({ file: f, samples });
  };

  return (
    <div className="flex flex-col gap-3">
      <select
        value={file}
        aria-label="Sortie à rejouer"
        onChange={(e) => void pick(e.target.value)}
        className="rounded-hair border border-rule bg-band px-2 py-2 text-ink"
      >
        <option value="">Choisir une sortie…</option>
        {rides.map((r) => (
          <option key={r.file} value={r.file}>
            {rideLabel(r.file)}
          </option>
        ))}
      </select>
      <div className="flex items-center justify-between">
        <span className="text-ink-3">{info}</span>
        <span className="flex gap-1" role="group" aria-label="Vitesse du rejeu">
          {[1, 10, 60].map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={props.speed === s}
              onClick={() => props.onSpeed(s)}
              className={`figure cursor-pointer rounded-hair border px-3 py-1 ${props.speed === s ? "border-ink bg-ink text-ground" : "border-rule text-ink-2"}`}
            >
              ×{s}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}

/** "2026-11-26-15-42-43.fit" -> "26/11/2026 à 15:42" */
function rideLabel(file: string): string {
  const m = file.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]} à ${m[4]}:${m[5]}` : file.replace(/\.fit$/i, "");
}
