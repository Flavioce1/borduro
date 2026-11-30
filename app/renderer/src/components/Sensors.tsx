import { useEffect, useReducer, useState } from "react";
import type { BleDeviceChoice } from "../../../shared/api";
import type { Settings } from "../../../shared/settings";
import type { SensorKind } from "../ble/sensors";
import { connect, disconnect, links, onLinksChange } from "../race/liveSensors";

/** Re-affiche le composant quand l'etat des capteurs change. */
export function useLinks() {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onLinksChange(refresh), []);
  return links;
}

const TITLES: Record<SensorKind, string> = {
  power: "Home-trainer ou capteur de puissance",
  hr: "Ceinture cardio",
};

/** Les deux lignes de connexion + la liste des capteurs trouves. */
export function SensorPanel() {
  const l = useLinks();
  const [known, setKnown] = useState<Settings["devices"]>({});
  useEffect(() => {
    void window.coach.getSettings().then((s) => setKnown(s.devices));
  }, [l.power.state, l.hr.state]);
  const [devices, setDevices] = useState<BleDeviceChoice[] | undefined>();
  useEffect(() => window.coach.onBleDevices(setDevices), []);
  const searching = l.power.state === "searching" || l.hr.state === "searching";
  useEffect(() => {
    if (!searching) setDevices(undefined);
  }, [searching]);

  return (
    <div>
      {(["power", "hr"] as const).map((kind) => (
        <SensorRow key={kind} kind={kind} knownName={known[kind]?.name} />
      ))}
      {devices && searching && <DeviceChooser devices={devices} />}
    </div>
  );
}

function SensorRow({ kind, knownName }: { kind: SensorKind; knownName: string | undefined }) {
  const s = useLinks()[kind];
  const name = s.handle?.name ?? knownName ?? "";
  const stateText = {
    idle: knownName ? `${knownName} · un clic pour reconnecter` : "non connecté",
    searching: knownName ? `recherche de ${knownName}… pédale pour le réveiller` : "recherche…",
    connected: `${name} · connecté`,
    reconnecting: `${name} · reconnexion…`,
    lost: `${name} · perdu`,
  }[s.state];
  const linked = s.state !== "idle" && s.state !== "searching";
  return (
    <div className="flex items-center justify-between gap-3 border-b border-rule px-4 py-3">
      <div className="flex min-w-0 flex-col">
        <span className="flex items-baseline gap-2">
          {TITLES[kind]}
          {s.state === "connected" && <span className="label text-ink">· OK</span>}
        </span>
        <span className={`truncate ${s.state === "lost" ? "text-ink" : "text-ink-3"}`}>{stateText}</span>
      </div>
      <button
        type="button"
        disabled={s.state === "searching"}
        onClick={() => (linked ? disconnect(kind) : void connect(kind))}
        className="label shrink-0 cursor-pointer rounded-hair border border-ink-2 px-3 py-2 text-ink hover:bg-band disabled:cursor-wait disabled:text-ink-3"
      >
        {linked ? "Déconnecter" : "Connecter"}
      </button>
    </div>
  );
}

function DeviceChooser({ devices }: { devices: BleDeviceChoice[] }) {
  return (
    <div className="border-b border-rule bg-band px-4 py-3" aria-label="Capteurs trouvés">
      <div className="mb-2 flex items-center justify-between">
        <span className="label">Capteurs trouvés</span>
        <button
          type="button"
          className="label cursor-pointer text-ink-2 hover:text-ink"
          onClick={() => window.coach.chooseBleDevice("")}
        >
          Annuler
        </button>
      </div>
      {devices.length === 0 && <p className="text-ink-3">Recherche… réveille le capteur en pédalant.</p>}
      <ul className="flex flex-col">
        {devices.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => window.coach.chooseBleDevice(d.id)}
              className="w-full cursor-pointer border-b border-rule py-2 text-left last:border-b-0 hover:text-ink-2"
            >
              {d.name}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
