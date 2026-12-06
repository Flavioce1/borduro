import { useEffect, useReducer, useState } from "react";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemSeparator, ItemTitle } from "@/components/ui/item";
import type { BleDeviceChoice } from "../../../shared/api";
import { t } from "../../../shared/i18n";
import type { Settings } from "../../../shared/settings";
import type { SensorKind } from "../ble/sensors";
import { connect, disconnect, links, onLinksChange } from "../race/liveSensors";

export function useLinks() {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onLinksChange(refresh), []);
  return links;
}

const sensorTitle = (kind: SensorKind): string => (kind === "power" ? t("Power meter") : t("Heart rate monitor"));

export function SensorPanel() {
  const { power, hr } = useLinks();
  const [known, setKnown] = useState<Settings["devices"]>({});
  useEffect(() => {
    void window.coach.getSettings().then((settings) => setKnown(settings.devices));
  }, [power.state, hr.state]);

  const [devices, setDevices] = useState<BleDeviceChoice[]>();
  useEffect(() => window.coach.onBleDevices(setDevices), []);
  const searching = power.state === "searching" || hr.state === "searching";
  useEffect(() => {
    if (!searching) setDevices(undefined);
  }, [searching]);

  return (
    <div className="grid gap-3">
      <ItemGroup aria-label={t("Sensors")}>
        <SensorRow kind="power" link={power} knownName={known.power?.name} />
        <ItemSeparator />
        <SensorRow kind="hr" link={hr} knownName={known.hr?.name} />
      </ItemGroup>
      {devices && searching && <DeviceChooser devices={devices} />}
    </div>
  );
}

function SensorRow({ kind, link, knownName }: { kind: SensorKind; link: (typeof links)[SensorKind]; knownName?: string }) {
  const name = link.handle?.name ?? knownName ?? "";
  const status = {
    idle: knownName ? t("{name} · disconnected", { name: knownName }) : t("Not connected"),
    searching: knownName ? t("Looking for {name}…", { name: knownName }) : t("Searching Bluetooth…"),
    connected: name ? t("{name} · connected", { name }) : t("Connected"),
    reconnecting: t("{name} · reconnecting…", { name }),
    lost: t("{name} · signal lost", { name }),
  }[link.state];
  const linked = link.state !== "idle" && link.state !== "searching";
  const action = linked ? t("Disconnect") : t("Connect");

  return (
    <Item role="listitem" size="sm" className="flex-nowrap px-0">
      <ItemContent className="min-w-0">
        <ItemTitle>{sensorTitle(kind)}</ItemTitle>
        <ItemDescription className="line-clamp-none text-pretty wrap-anywhere" role="status">{status}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button
          type="button"
          disabled={link.state === "searching"}
          onClick={() => (linked ? disconnect(kind) : void connect(kind))}
          aria-label={`${action} — ${sensorTitle(kind)}`}
          variant="outline"
        >
          {action}
        </Button>
      </ItemActions>
    </Item>
  );
}

function DeviceChooser({ devices }: { devices: BleDeviceChoice[] }) {
  return (
    <section className="border-t border-border pt-3" aria-label={t("Sensors found")}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-semibold">{t("Sensors found")}</h3>
        <Button type="button" variant="ghost" onClick={() => window.coach.chooseBleDevice("")}>{t("Cancel")}</Button>
      </div>
      {devices.length === 0 && <p className="text-sm text-muted-foreground">{t("Pedal to wake up your sensor.")}</p>}
      <ItemGroup>
        {devices.map((device) => (
          <Item key={device.id} role="listitem" className="p-0">
            <Button type="button" variant="ghost" className="h-auto min-h-9 w-full justify-start whitespace-normal" onClick={() => window.coach.chooseBleDevice(device.id)}>
              {device.name}
            </Button>
          </Item>
        ))}
      </ItemGroup>
    </section>
  );
}
