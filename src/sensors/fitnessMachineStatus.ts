/**
 * Parser for the "Fitness Machine Status" characteristic (0x2ADA) of the Fitness Machine service (0x1826).
 * Specification: Bluetooth SIG, Fitness Machine Service v1.0.1 (2024-10-01), section 4.17, Tables 4.26
 * and 4.27; the simulation parameters follow Table 4.20 (section 4.16.2.18), the stop/pause information
 * Table 4.16.
 *
 * The trainer notifies this characteristic when its state changes, for example when the game controlling
 * it sends a new grade. The spec (4.17.1) says a change made by one client "shall" be notified to the
 * other connected clients: that is how Borduro could read the grade while the game controls the trainer.
 * Whether a given trainer really does it is a field-test question. Borduro only subscribes; it never
 * writes the control point.
 */

export type SpinDownStatus = "requested" | "success" | "error" | "stop-pedaling" | "unknown";

export interface IndoorBikeSimulation {
  /** Wind speed in m/s (positive = headwind). SINT16, resolution 0.001. */
  windSpeedMs: number;
  /** Grade in percent. SINT16, resolution 0.01. */
  gradePercent: number;
  /** Coefficient of rolling resistance. UINT8, resolution 0.0001. */
  crr: number;
  /** Wind resistance coefficient (kg/m in FTMS v1.0, "unitless" in v1.0.1). UINT8, resolution 0.01. */
  cw: number;
}

export type FitnessMachineStatus = { opCode: number } & (
  | { kind: "reset" }
  | { kind: "stopped-or-paused"; control: "stop" | "pause" | "unknown" }
  | { kind: "stopped-by-safety-key" }
  | { kind: "started-or-resumed" }
  | { kind: "target-speed"; kmh: number }
  | { kind: "target-incline"; percent: number }
  | { kind: "target-resistance"; level: number }
  | { kind: "target-power"; watts: number }
  | { kind: "target-heart-rate"; bpm: number }
  | { kind: "targeted-expended-energy"; calories: number }
  | { kind: "targeted-steps"; steps: number }
  | { kind: "targeted-strides"; strides: number }
  | { kind: "targeted-distance"; meters: number }
  | { kind: "targeted-training-time"; seconds: number }
  /** Targeted time in 2, 3 or 5 heart-rate zones, in seconds, lightest zone first. */
  | { kind: "targeted-time-in-zones"; seconds: number[] }
  | { kind: "indoor-bike-simulation"; simulation: IndoorBikeSimulation }
  | { kind: "wheel-circumference"; mm: number }
  | { kind: "spin-down"; status: SpinDownStatus }
  | { kind: "targeted-cadence"; rpm: number }
  | { kind: "control-permission-lost" }
  /** Op codes reserved for future use: kept so the diagnostics can show them. */
  | { kind: "unknown" }
);

export const FITNESS_MACHINE_STATUS_UUID = 0x2ada;

const SPIN_DOWN: Record<number, SpinDownStatus> = { 1: "requested", 2: "success", 3: "error", 4: "stop-pedaling" };

export function parseFitnessMachineStatus(view: DataView): FitnessMachineStatus {
  if (view.byteLength < 1) throw new Error("Fitness Machine Status frame empty.");
  const opCode = view.getUint8(0);
  const need = (size: number) => {
    if (view.byteLength < 1 + size) throw new Error(`Fitness Machine Status frame truncated (op code 0x${opCode.toString(16)}).`);
  };
  const u8 = () => (need(1), view.getUint8(1));
  const u16 = (at = 1) => (need(at - 1 + 2), view.getUint16(at, true));
  const s16 = () => (need(2), view.getInt16(1, true));
  const u24 = () => (need(3), view.getUint16(1, true) + (view.getUint8(3) << 16));
  const zones = (n: number) => Array.from({ length: n }, (_, i) => u16(1 + 2 * i));

  switch (opCode) {
    case 0x01:
      return { opCode, kind: "reset" };
    case 0x02: {
      const c = u8();
      return { opCode, kind: "stopped-or-paused", control: c === 1 ? "stop" : c === 2 ? "pause" : "unknown" };
    }
    case 0x03:
      return { opCode, kind: "stopped-by-safety-key" };
    case 0x04:
      return { opCode, kind: "started-or-resumed" };
    case 0x05:
      return { opCode, kind: "target-speed", kmh: u16() / 100 };
    case 0x06:
      return { opCode, kind: "target-incline", percent: s16() / 10 };
    case 0x07:
      // v1.0.1 says SINT16 here, v1.0 and the control point say UINT8: read what the trainer sent.
      return { opCode, kind: "target-resistance", level: (view.byteLength >= 3 ? s16() : u8()) / 10 };
    case 0x08:
      return { opCode, kind: "target-power", watts: s16() };
    case 0x09:
      return { opCode, kind: "target-heart-rate", bpm: u8() };
    case 0x0a:
      return { opCode, kind: "targeted-expended-energy", calories: u16() };
    case 0x0b:
      return { opCode, kind: "targeted-steps", steps: u16() };
    case 0x0c:
      return { opCode, kind: "targeted-strides", strides: u16() };
    case 0x0d:
      return { opCode, kind: "targeted-distance", meters: u24() };
    case 0x0e:
      return { opCode, kind: "targeted-training-time", seconds: u16() };
    case 0x0f:
      return { opCode, kind: "targeted-time-in-zones", seconds: zones(2) };
    case 0x10:
      return { opCode, kind: "targeted-time-in-zones", seconds: zones(3) };
    case 0x11:
      return { opCode, kind: "targeted-time-in-zones", seconds: zones(5) };
    case 0x12: {
      need(6);
      return {
        opCode,
        kind: "indoor-bike-simulation",
        simulation: {
          windSpeedMs: view.getInt16(1, true) / 1000,
          gradePercent: view.getInt16(3, true) / 100,
          crr: view.getUint8(5) / 10_000,
          cw: view.getUint8(6) / 100,
        },
      };
    }
    case 0x13:
      return { opCode, kind: "wheel-circumference", mm: u16() / 10 };
    case 0x14:
      return { opCode, kind: "spin-down", status: SPIN_DOWN[u8()] ?? "unknown" };
    case 0x15:
      return { opCode, kind: "targeted-cadence", rpm: u16() / 2 };
    case 0xff:
      return { opCode, kind: "control-permission-lost" };
    default:
      return { opCode, kind: "unknown" };
  }
}
