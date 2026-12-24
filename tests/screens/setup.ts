import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { setLanguage } from "../../app/shared/i18n";
import { disconnectSensors } from "./app";

// A failure says what was looked for; the whole page after it hides the reason.
configure({ getElementError: (message) => new Error(message ?? "Not found on the page") });

// The 3D scene needs WebGL: the flat drawing stays in its place, as on a computer without it.
vi.mock("../../app/renderer/src/three/trainerScene", () => ({
  createTrainerScene: () => {
    throw new Error("No WebGL");
  },
}));

// The Bluetooth link is replaced; everything above it (state, readings, race) is the app's own code.
vi.mock("../../app/renderer/src/ble/sensors", async () => (await import("./bluetooth")).fakeBluetooth);

// Figures appear at their value instead of rolling to it.
vi.stubGlobal("matchMedia", (query: string) => ({
  matches: query.includes("reduced-motion"),
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
}));

// Nothing is laid out here, so nothing ever changes size.
vi.stubGlobal("ResizeObserver", class {
  observe() {}
  unobserve() {}
  disconnect() {}
});

afterEach(() => {
  cleanup();
  disconnectSensors();
  vi.useRealTimers();
  vi.restoreAllMocks();
  setLanguage("en");
});
