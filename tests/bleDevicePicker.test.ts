import { afterEach, describe, expect, it, vi } from "vitest";
import { BleDevicePicker, matchKnownDevice } from "../app/main/bleDevicePicker";
import { setLanguage, t } from "../app/shared/i18n";

afterEach(() => {
  setLanguage("en");
});

describe("matchKnownDevice", () => {
  it("never matches an unnamed device by the English placeholder", () => {
    setLanguage("en");
    const placeholder = t("Unnamed sensor");
    const neighbour = { id: "neighbour-id", name: placeholder };
    const known = { id: "my-strap-id", name: placeholder };
    expect(matchKnownDevice([neighbour], known)).toBeUndefined();
  });

  it("never matches an unnamed device by the French placeholder across locales", () => {
    setLanguage("fr");
    const frPlaceholder = t("Unnamed sensor");
    setLanguage("en");
    const enPlaceholder = t("Unnamed sensor");
    const neighbour = { id: "neighbour-id", name: enPlaceholder };
    const known = { id: "my-strap-id", name: frPlaceholder };
    expect(matchKnownDevice([neighbour], known)).toBeUndefined();
    expect(matchKnownDevice([{ id: "neighbour-id", name: frPlaceholder }], known)).toBeUndefined();
  });

  it("never matches by empty or whitespace-only name", () => {
    expect(matchKnownDevice([{ id: "other", name: "" }], { id: "mine", name: "" })).toBeUndefined();
    expect(matchKnownDevice([{ id: "other", name: "   " }], { id: "mine", name: "   " })).toBeUndefined();
  });

  it("still matches an unnamed device by its exact id", () => {
    const placeholder = t("Unnamed sensor");
    const neighbour = { id: "neighbour-id", name: placeholder };
    const mine = { id: "my-strap-id", name: placeholder };
    expect(matchKnownDevice([neighbour, mine], { id: "my-strap-id", name: placeholder })).toEqual(mine);
  });

  it("matches by id before falling back to name", () => {
    const otherSameName = { id: "other-id", name: "KICKR CORE" };
    const mineRenamed = { id: "my-id", name: "KICKR CORE 2" };
    expect(matchKnownDevice([otherSameName, mineRenamed], { id: "my-id", name: "KICKR CORE" })).toEqual(mineRenamed);
  });

  it("matches by real advertised name when exactly one device has it", () => {
    const kickr = { id: "new-id", name: "KICKR CORE 1234" };
    const hrm = { id: "hrm-id", name: "HRM-Pro" };
    expect(matchKnownDevice([kickr, hrm], { id: "old-id", name: "KICKR CORE 1234" })).toEqual(kickr);
  });

  it("refuses to auto-match when two devices share the same real name", () => {
    const first = { id: "id-1", name: "KICKR CORE" };
    const second = { id: "id-2", name: "KICKR CORE" };
    expect(matchKnownDevice([first, second], { id: "old-id", name: "KICKR CORE" })).toBeUndefined();
  });
});

describe("BleDevicePicker", () => {
  it("saves the chosen device under the kind that opened the chooser", () => {
    const picker = new BleDevicePicker();
    const callback = vi.fn();

    picker.expect("power");
    const result = picker.select([{ deviceId: "kickr-1", deviceName: "KICKR CORE" }], callback, {});
    expect(result).toEqual({ matched: false, devices: [{ id: "kickr-1", name: "KICKR CORE" }] });

    const saved = picker.choose("kickr-1");
    expect(saved).toEqual({ kind: "power", device: { id: "kickr-1", name: "KICKR CORE" } });
    expect(callback).toHaveBeenCalledWith("kickr-1");
  });

  it("keeps the original kind across repeated device-list updates while the chooser is open", () => {
    const picker = new BleDevicePicker();
    const cb1 = vi.fn();
    const cb2 = vi.fn();
    const known = { hr: { id: "hrm-1", name: "HRM-Pro" } };

    picker.expect("power");
    picker.select([{ deviceId: "other-1", deviceName: "Trainer" }], cb1, known);

    // Electron fires select-bluetooth-device again as scanning finds more devices.
    const updated = picker.select(
      [
        { deviceId: "other-1", deviceName: "Trainer" },
        { deviceId: "hrm-1", deviceName: "HRM-Pro" },
      ],
      cb2,
      known,
    );
    expect(updated.matched).toBe(false);
    expect(cb2).not.toHaveBeenCalled();

    expect(picker.choose("other-1")).toEqual({ kind: "power", device: { id: "other-1", name: "Trainer" } });
    expect(cb2).toHaveBeenCalledWith("other-1");
  });

  it("cancels a chooser Electron dropped and saves the next pick under the new kind", () => {
    const picker = new BleDevicePicker();
    const stale = vi.fn();
    const fresh = vi.fn();

    picker.expect("power");
    picker.select([{ deviceId: "kickr-1", deviceName: "KICKR CORE" }], stale, {});
    // No choose() ever arrives for that request; the rider then searches for a heart rate strap.
    picker.expect("hr");
    expect(stale).toHaveBeenCalledWith("");

    picker.select([{ deviceId: "hrm-1", deviceName: "HRM-Pro" }], fresh, {});
    expect(picker.choose("hrm-1")).toEqual({ kind: "hr", device: { id: "hrm-1", name: "HRM-Pro" } });
    expect(fresh).toHaveBeenCalledWith("hrm-1");
  });

  it("clears pending state after cancel and allows a new request for another kind", () => {
    const picker = new BleDevicePicker();
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    picker.expect("power");
    picker.select([{ deviceId: "kickr-1", deviceName: "KICKR CORE" }], cb1, {});
    expect(picker.choose("")).toBeUndefined();
    expect(cb1).toHaveBeenCalledWith("");

    // Stale choose after cancel does nothing.
    expect(picker.choose("kickr-1")).toBeUndefined();

    // New request for HR works normally now that no chooser is pending.
    picker.expect("hr");
    picker.select([{ deviceId: "hrm-1", deviceName: "HRM-Pro" }], cb2, {});
    expect(picker.choose("hrm-1")).toEqual({ kind: "hr", device: { id: "hrm-1", name: "HRM-Pro" } });
    expect(cb2).toHaveBeenCalledWith("hrm-1");
  });

  it("allows updating expected kind if the previous request never opened a chooser", () => {
    const picker = new BleDevicePicker();
    const callback = vi.fn();

    picker.expect("power");
    // e.g. requestDevice failed before select-bluetooth-device fired.
    picker.expect("hr");
    picker.select([{ deviceId: "hrm-1", deviceName: "HRM-Pro" }], callback, {});
    expect(picker.choose("hrm-1")).toEqual({ kind: "hr", device: { id: "hrm-1", name: "HRM-Pro" } });
  });

  it("does not auto-match a neighbour's unnamed sensor when an unnamed sensor was saved", () => {
    const picker = new BleDevicePicker();
    const callback = vi.fn();
    const known = { hr: { id: "my-strap", name: t("Unnamed sensor") } };

    picker.expect("hr");
    const result = picker.select([{ deviceId: "partner-strap", deviceName: "" }], callback, known);
    expect(result).toEqual({ matched: false, devices: [{ id: "partner-strap", name: "Unnamed sensor" }] });
    expect(callback).not.toHaveBeenCalled();
  });

  it("lists a sensor heard before its name in the app language, not with the words of the system", () => {
    setLanguage("fr");
    const result = new BleDevicePicker().select(
      [{ deviceId: "24:0A:C4:00:11:22", deviceName: "Unknown or Unsupported Device (24:0A:C4:00:11:22)" }, { deviceId: "kickr", deviceName: "KICKR CORE (2)" }],
      vi.fn(),
      {},
    );
    expect(!result.matched && result.devices.map((device) => device.name)).toEqual(["Capteur sans nom (24:0A:C4:00:11:22)", "KICKR CORE (2)"]);
  });

  it("treats whitespace-only advertised names as unnamed sensors", () => {
    const picker = new BleDevicePicker();
    const callback = vi.fn();
    const known = { hr: { id: "my-strap", name: "   " } };

    picker.expect("hr");
    const result = picker.select([{ deviceId: "partner-strap", deviceName: "   " }], callback, known);
    expect(result).toEqual({ matched: false, devices: [{ id: "partner-strap", name: "Unnamed sensor" }] });
    expect(callback).not.toHaveBeenCalled();
  });
});
