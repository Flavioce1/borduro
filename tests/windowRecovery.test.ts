import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MAX_RELOADS, RELOAD_WINDOW_MS, reloadAfterCrash } from "../app/main/windowRecovery";

class FakeContents extends EventEmitter {
  destroyed = false;
  reload = vi.fn();
  isDestroyed() {
    return this.destroyed;
  }
}

let contents: FakeContents;
let nowMs: number;
const onGiveUp = vi.fn();
const settle = () => new Promise((resolve) => setImmediate(resolve));
const crash = async (reason = "crashed") => {
  contents.emit("render-process-gone", {}, { reason });
  await settle();
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  contents = new FakeContents();
  nowMs = 1_000_000;
  onGiveUp.mockClear();
  reloadAfterCrash(contents, { onGiveUp, now: () => nowMs });
});
afterEach(() => vi.restoreAllMocks());

it("reloads the window when its process crashes, not when it ends normally", async () => {
  await crash("clean-exit");
  expect(contents.reload).not.toHaveBeenCalled();
  await crash("oom");
  expect(contents.reload).toHaveBeenCalledTimes(1);
});

it("gives up on a window that keeps crashing, and starts again once the crashes are far apart", async () => {
  for (let i = 0; i < MAX_RELOADS; i++) await crash();
  expect(onGiveUp).not.toHaveBeenCalled();
  await crash();
  expect(contents.reload).toHaveBeenCalledTimes(MAX_RELOADS);
  expect(onGiveUp).toHaveBeenCalledTimes(1);
  nowMs += RELOAD_WINDOW_MS;
  await crash();
  expect(contents.reload).toHaveBeenCalledTimes(MAX_RELOADS + 1);
});

it("leaves a window closed meanwhile alone", async () => {
  contents.emit("render-process-gone", {}, { reason: "crashed" });
  contents.destroyed = true;
  await settle();
  expect(contents.reload).not.toHaveBeenCalled();
});
