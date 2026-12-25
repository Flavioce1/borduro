import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followScreenCapture } from "../app/renderer/src/race/screenCapture";
import type { ScreenCaptureRequest } from "../app/shared/screen";

const REQUEST: ScreenCaptureRequest = { sourceId: "window:1", game: "rouvy", region: { x: 0, y: 0, w: 1, h: 0.4 }, pictures: false };

interface FakeTrack {
  live: boolean;
  stop: () => void;
  addEventListener: () => void;
}

interface FakePlayer {
  srcObject: unknown;
  videoWidth: number;
  videoHeight: number;
  play: () => Promise<void>;
}

/** The main process asks for the window again every 20 s for as long as its numbers are not found, or no longer move. */
describe("the capture of the game's window", () => {
  let tracks: FakeTrack[];
  let players: FakePlayer[];
  let play: () => Promise<void>;
  let ask: (request?: ScreenCaptureRequest) => void;
  const sendScreenFrame = vi.fn();
  const held = () => ({ live: tracks.filter((track) => track.live).length, streams: players.filter((player) => player.srcObject).length, timers: vi.getTimerCount() });

  beforeEach(() => {
    vi.useFakeTimers();
    tracks = [];
    players = [];
    play = async () => undefined;
    sendScreenFrame.mockClear();
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => {
      const track: FakeTrack = { live: true, stop: () => { track.live = false; }, addEventListener: () => undefined };
      tracks.push(track);
      return { getTracks: () => [track], getVideoTracks: () => [track] };
    } } });
    vi.stubGlobal("document", { createElement: (name: string) => {
      if (name === "canvas") {
        const getImageData = (_x: number, _y: number, width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) });
        return { width: 0, height: 0, getContext: () => ({ drawImage: () => undefined, getImageData }) };
      }
      const player: FakePlayer = { srcObject: null, videoWidth: 20, videoHeight: 10, play: () => play() };
      players.push(player);
      return player;
    } });
    vi.stubGlobal("window", { coach: {
      onScreenCapture: (listener: typeof ask) => { ask = listener; return () => undefined; },
      screenStatus: async () => ({}),
      screenCaptureEnded: vi.fn(),
      sendScreenFrame,
    } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("holds one stream and one timer, however often it starts again", async () => {
    const leave = followScreenCapture();
    for (let again = 0; again < 180; again++) {
      ask(REQUEST);
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(sendScreenFrame).toHaveBeenCalledTimes(360);
    expect(held()).toEqual({ live: 1, streams: 1, timers: 1 });
    leave();
    expect(held()).toEqual({ live: 0, streams: 0, timers: 0 });
  });

  it("leaves no timer behind when it stops before the first picture", async () => {
    let started: () => void = () => undefined;
    play = () => new Promise((resolve) => { started = resolve; });
    followScreenCapture();
    ask(REQUEST);
    await vi.advanceTimersByTimeAsync(100);
    ask(undefined);
    started();
    await vi.advanceTimersByTimeAsync(5000);
    expect(held()).toEqual({ live: 0, streams: 0, timers: 0 });
  });
});
