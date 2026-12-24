import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ZwiftFolders } from "../app/main/platform";
import { followZwift } from "../app/main/zwift";

describe("following the folder the game writes in", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("moves to the other folder when the game does, and only then", () => {
    let folders: ZwiftFolders = { live: "documents", earlier: [] };
    const events: string[] = [];
    const stop = followZwift(() => folders, ({ live, earlier }) => {
      events.push(`watch ${live} (${earlier.join()})`);
      return () => void events.push(`stop ${live}`);
    }, 1000);
    vi.advanceTimersByTime(5000);
    expect(events).toEqual(["watch documents ()"]);

    folders = { live: "local", earlier: ["documents"] };
    vi.advanceTimersByTime(3000);
    expect(events).toEqual(["watch documents ()", "stop documents", "watch local (documents)"]);

    stop();
    folders = { live: "documents", earlier: [] };
    vi.advanceTimersByTime(3000);
    expect(events.slice(3)).toEqual(["stop local"]);
  });
});
