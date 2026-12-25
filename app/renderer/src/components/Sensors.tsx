import { Activity, HeartPulse } from "lucide-react";
import { useEffect, useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { BleDeviceChoice } from "../../../shared/api";
import { t } from "../../../shared/i18n";
import type { Settings } from "../../../shared/settings";
import type { SensorKind } from "../ble/sensors";
import { connect, disconnect, links, onLinksChange } from "../race/liveSensors";
import { playSfx } from "../sfx/sfx";

export function useLinks() {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onLinksChange(refresh), []);
  return links;
}

const sensorTitle = (kind: SensorKind): string => (kind === "power" ? t("Power meter") : t("Heart rate monitor"));

/**
 * The sensors saved for the next time. The main process saves and forgets them by itself, so the settings already
 * loaded can be out of date: they only serve until it answers.
 */
export function useSavedDevices(loaded?: Settings): Settings["devices"] {
  const { power, hr } = useLinks();
  const [saved, setSaved] = useState<Settings["devices"]>(loaded?.devices ?? {});
  useEffect(() => {
    let active = true;
    window.coach.getSettings().then((settings) => { if (active) setSaved(settings.devices); }, () => undefined);
    return () => { active = false; };
  }, [power.state, hr.state]);
  return saved;
}

export function SensorPanel() {
  const { power, hr } = useLinks();
  const known = useSavedDevices();

  const [devices, setDevices] = useState<BleDeviceChoice[]>();
  useEffect(() => window.coach.onBleDevices(setDevices), []);
  const searching = power.state === "searching" || hr.state === "searching";
  useEffect(() => {
    if (!searching) setDevices(undefined);
  }, [searching]);

  // A sensor that has just connected says so.
  const before = useRef({ power: power.state, hr: hr.state });
  useEffect(() => {
    const was = before.current;
    if ((power.state === "connected" && was.power === "searching") || (hr.state === "connected" && was.hr === "searching")) {
      playSfx("connect");
    }
    before.current = { power: power.state, hr: hr.state };
  }, [power.state, hr.state]);

  return (
    <div className="grid gap-3">
      <div role="list" aria-label={t("Sensors")}>
        <SensorRow kind="power" link={power} knownName={known.power?.name} searching={searching} />
        <SensorRow kind="hr" link={hr} knownName={known.hr?.name} searching={searching} />
      </div>
      {devices && searching && <DeviceChooser devices={devices} />}
    </div>
  );
}

function SensorRow({ kind, link, knownName, searching }: { kind: SensorKind; link: (typeof links)[SensorKind]; knownName?: string; searching: boolean }) {
  const name = link.handle?.name ?? knownName ?? "";
  const status = {
    idle: knownName ? t("{name} · disconnected", { name: knownName }) : t("Not connected"),
    searching: knownName ? t("Looking for {name}…", { name: knownName }) : t("Searching Bluetooth…"),
    connected: name ? t("{name} · connected", { name }) : t("Connected"),
    reconnecting: t("{name} · reconnecting…", { name }),
    lost: t("{name} · signal lost", { name }),
  }[link.state];
  const silent = link.state === "connected" && link.silent === true;
  const linked = link.state !== "idle" && link.state !== "searching";
  const action = linked ? t("Disconnect") : t("Connect");
  const Icon = kind === "power" ? Activity : HeartPulse;

  return (
    <div role="listitem" className="sensor-row" data-state={link.state}>
      <span className="sensor-icon" aria-hidden><Icon className="size-[18px]" /></span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-[600]">{sensorTitle(kind)}</p>
        <p className="flex items-center gap-1.5 text-[13px] text-pretty text-muted-foreground wrap-anywhere" role="status">
          <span className="status-dot" data-state={silent ? "lost" : link.state} aria-hidden />
          {silent ? t("{name} · connected, no data", { name }) : status}
        </p>
        {silent && (
          <p className="text-[13px] text-pretty text-muted-foreground">
            {kind === "power" ? t("Pedal to wake up your sensor.") : t("Moisten the strap and check that it touches your skin.")}
          </p>
        )}
        {link.problem && <p className="text-[13px] text-destructive" role="alert">{link.problem}</p>}
      </div>
      <Button
        type="button"
        size="sm"
        disabled={link.state === "searching" || (!linked && searching)}
        onClick={() => (linked ? disconnect(kind) : void connect(kind))}
        aria-label={`${action}: ${sensorTitle(kind)}`}
        variant="outline"
        data-sfx="tap"
      >
        {action}
      </Button>
    </div>
  );
}

function DeviceChooser({ devices }: { devices: BleDeviceChoice[] }) {
  return (
    <section className="rise rounded-[14px] border border-border bg-[var(--well)] p-3" aria-label={t("Sensors found")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-[620]">{t("Sensors found")}</h3>
        <Button type="button" variant="ghost" size="sm" onClick={() => window.coach.chooseBleDevice("")}>{t("Cancel")}</Button>
      </div>
      {devices.length === 0 && <p className="text-sm text-muted-foreground">{t("Pedal to wake up your sensor.")}</p>}
      <div role="list" className="mt-1 grid gap-1">
        {devices.map((device) => (
          <div key={device.id} role="listitem">
            <Button type="button" variant="ghost" className="h-auto min-h-9 w-full justify-start whitespace-normal py-1.5 text-left" onClick={() => window.coach.chooseBleDevice(device.id)}>
              {device.name}
            </Button>
          </div>
        ))}
      </div>
    </section>
  );
}
