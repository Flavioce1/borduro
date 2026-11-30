import { useEffect, useState } from "react";
import type { Sample } from "../../../../src/types";
import type { ProfileMessage } from "../../../shared/api";
import { SensorPanel, useLinks } from "../components/Sensors";
import { fmtInt, fmtKm, parsePositive } from "../format";
import type { RaceSource } from "../race/engine";

/** Avant la course : profil, source des donnees, distance, depart. */
export function Before(props: {
  profile: ProfileMessage | undefined;
  onStart: (source: RaceSource, raceDistanceM: number) => void;
  onBench: () => void;
  onSettings: () => void;
}) {
  const links = useLinks();
  const [sourceKind, setSourceKind] = useState<"sensors" | "replay">("sensors");
  const [rides, setRides] = useState<{ file: string; sizeKb: number }[]>([]);
  const [file, setFile] = useState("");
  const [samples, setSamples] = useState<Sample[] | undefined>();
  const [speed, setSpeed] = useState(10);
  const [kmText, setKmText] = useState("");

  useEffect(() => {
    void window.coach.listRides().then(setRides);
  }, []);

  const pickRide = async (f: string) => {
    setFile(f);
    setSamples(undefined);
    if (!f) return;
    const s = await window.coach.loadRide(f);
    setSamples(s);
    const last = s[s.length - 1];
    // Par defaut, la "course" rejouee est la sortie entiere.
    if (last?.distanceM) setKmText(fmtKm(last.distanceM));
  };

  const raceM = (parsePositive(kmText) ?? 0) * 1000;
  const p = props.profile;
  const ready =
    p?.ok === true &&
    raceM > 0 &&
    (sourceKind === "sensors" ? links.power.state === "connected" : samples !== undefined && samples.length > 0);

  const start = () => {
    if (!ready) return;
    const source: RaceSource =
      sourceKind === "sensors" ? { kind: "sensors" } : { kind: "replay", file, samples: samples ?? [], speed };
    props.onStart(source, raceM);
  };

  return (
    <main className="flex min-h-full flex-col">
      <header className="flex items-center justify-between border-b border-rule px-4 py-3">
        <span className="label">Avant la course</span>
        <span className="flex gap-4">
          <button type="button" onClick={props.onBench} className="label cursor-pointer hover:text-ink">
            Banc d'essai
          </button>
          <button type="button" onClick={props.onSettings} className="label cursor-pointer hover:text-ink">
            Réglages
          </button>
        </span>
      </header>

      <section className="border-b border-rule px-4 py-4" aria-label="Profil">
        <h2 className="label mb-3">Ton profil</h2>
        {!p && <p className="text-ink-3">Lecture de tes sorties Zwift…</p>}
        {p?.ok === false && <p>Profil impossible : {p.error}</p>}
        {p?.ok && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Stat label="Puissance critique" value={fmtInt(p.model.cp)} unit="W" />
              <Stat label="Réserve W'" value={(p.model.wPrime / 1000).toFixed(1).replace(".", ",")} unit="kJ" />
            </div>
            <div className="mt-4 grid grid-cols-4 gap-2 border-t border-rule pt-3">
              {p.curve.map((c) => (
                <div key={c.windowS} className="flex flex-col">
                  <span className="label">{c.windowS < 60 ? `${c.windowS} s` : `${c.windowS / 60} min`}</span>
                  <span className="figure text-lead">{fmtInt(c.watts)} W</span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-ink-3">
              {p.rides} sorties lues · marge de sécurité {Math.round((1 - p.safety) * 100)} % sous tes records
            </p>
          </>
        )}
      </section>

      <section className="border-b border-rule" aria-label="Source des données">
        <div className="grid grid-cols-2 border-b border-rule" role="radiogroup" aria-label="Source">
          {(
            [
              ["sensors", "Capteurs"],
              ["replay", "Rejeu d'une sortie"],
            ] as const
          ).map(([kind, label]) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={sourceKind === kind}
              onClick={() => setSourceKind(kind)}
              className={`label cursor-pointer py-3 ${sourceKind === kind ? "bg-band text-ink" : "text-ink-3 hover:text-ink-2"}`}
            >
              {label}
            </button>
          ))}
        </div>
        {sourceKind === "sensors" ? (
          <SensorPanel />
        ) : (
          <div className="flex flex-col gap-3 px-4 py-4">
            <label className="flex flex-col gap-1">
              <span className="label">Sortie</span>
              <select
                value={file}
                onChange={(e) => void pickRide(e.target.value)}
                className="rounded-hair border border-rule bg-band px-2 py-2 text-ink"
              >
                <option value="">Choisir…</option>
                {rides.map((r) => (
                  <option key={r.file} value={r.file}>
                    {r.file.replace(".fit", "")}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center justify-between">
              <span className="label">Vitesse du rejeu</span>
              <span className="flex gap-1">
                {[1, 10, 60].map((s) => (
                  <button
                    key={s}
                    type="button"
                    aria-pressed={speed === s}
                    onClick={() => setSpeed(s)}
                    className={`figure cursor-pointer rounded-hair border px-3 py-1 ${speed === s ? "border-ink bg-ink text-ground" : "border-rule text-ink-2"}`}
                  >
                    ×{s}
                  </button>
                ))}
              </span>
            </div>
            {samples && (
              <p className="text-ink-3">
                {Math.round((samples[samples.length - 1]?.t ?? 0) / 60)} min · {samples.length} mesures
              </p>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-4 px-4 py-4" aria-label="Course">
        <label className="flex items-center justify-between gap-3">
          <span className="label">Distance de la course</span>
          <span className="flex items-baseline gap-1">
            <input
              inputMode="decimal"
              value={kmText}
              onChange={(e) => setKmText(e.target.value)}
              placeholder="—"
              className="figure w-24 rounded-hair border border-rule bg-band px-2 py-1 text-right text-figure-s text-ink placeholder:text-ink-3"
            />
            <span className="text-ink-2">km</span>
          </span>
        </label>
        <button
          type="button"
          onClick={start}
          disabled={!ready}
          className="figure cursor-pointer rounded-hair bg-ink px-3 py-3 text-figure-s text-ground uppercase disabled:cursor-not-allowed disabled:bg-band disabled:text-ink-3"
        >
          Départ
        </button>
        {!ready && p?.ok && (
          <p className="text-ink-3">
            {sourceKind === "sensors" && links.power.state !== "connected"
              ? "Connecte d'abord ton home-trainer."
              : raceM <= 0
                ? "Saisis la distance de la course."
                : "Choisis une sortie à rejouer."}
          </p>
        )}
      </section>
    </main>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="label">{label}</span>
      <span className="flex items-baseline gap-1">
        <span className="figure text-figure-m">{value}</span>
        <span className="text-ink-2">{unit}</span>
      </span>
    </div>
  );
}
