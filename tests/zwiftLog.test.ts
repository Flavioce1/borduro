import { describe, expect, it } from "vitest";
import { gameJustOpened, parseZwiftLogRoute, rideClosed } from "../app/main/zwiftLog";

describe("parseZwiftLogRoute", () => {
  it("extracts the total distance (route + lead-in) and elevation gain from Log.txt", () => {
    const sampleLog = [
      "[18:17:17] INFO LEVEL: [Route] Route stats: 1000000cm long with 50000cm leadin and 10000cm ascent",
      "[18:17:20] INFO LEVEL: [Route] Route stats: 2079177.375000cm long with 133204.562500cm leadin and 22634.781250cm ascent",
    ].join("\n");

    const info = parseZwiftLogRoute(sampleLog, 1_700_000_000_000);
    expect(info).toEqual({
      totalDistanceM: 22124,
      routeDistanceM: 20792,
      leadinM: 1332,
      ascentM: 226,
      riding: false,
      atStart: false,
      logMtimeMs: 1_700_000_000_000,
    });
  });

  it("reads the stats line written with a comma before the ascent", () => {
    const line = "[18:00:00] INFO LEVEL: [Route] Route stats: 1000000.00cm long with 50000.00cm leadin, 12000.00cm ascent";
    expect(parseZwiftLogRoute(line, 1000)).toMatchObject({ totalDistanceM: 10_500, leadinM: 500, ascentM: 120 });
  });

  it("returns undefined when there is no Route stats line", () => {
    expect(parseZwiftLogRoute("[18:00:00] INFO: startup", 1000)).toBeUndefined();
  });

  describe("a ride open in the game", () => {
    const opened = [
      "[11:27:02] INFO LEVEL: [GameState] ZSF_LOADING -> ZSF_DROPIN_SCREEN",
      "[11:27:10] FPS 120.00, 1000,  500, -300",
      "[11:27:40] INFO LEVEL: [Route] Setting Route:   Made-up Loop",
      "[11:27:41] INFO LEVEL: [Route] Route stats: 1000000.000000cm long with 100000.000000cm leadin and 12000.000000cm ascent",
      "[11:27:42] INFO LEVEL: [GameState] ZSF_DROPIN_SCREEN -> ZSF_RIDE",
    ];
    const still = ["[11:27:50] FPS 120.00, 93588,  9493, -32124", "[11:27:58] FPS 118.42, 93588,  9493, -32124"];
    const parse = (...lines: string[]) => parseZwiftLogRoute(lines.join("\n"), 1000);

    it("is seen before the first pedal stroke, with the name of its route", () => {
      expect(parse(...opened, ...still)).toMatchObject({ name: "Made-up Loop", riding: true, atStart: true });
    });

    it("reads a log written on Windows", () => {
      expect(parseZwiftLogRoute([...opened, ...still].join("\r\n"), 1000)).toMatchObject({ name: "Made-up Loop", riding: true, atStart: true });
    });

    it("is no longer at its start once a position changes", () => {
      expect(parse(...opened, ...still, "[11:28:06] FPS 120.00, 93590,  9493, -32124")).toMatchObject({ riding: true, atStart: false });
    });

    it("does not claim a standstill before any position is logged", () => {
      expect(parse(...opened)).toMatchObject({ riding: true, atStart: false });
    });

    it("ends when the rider goes back to the menu", () => {
      expect(parse(...opened, ...still, "[11:40:00] INFO LEVEL: [GameState] ZSF_RIDE -> ZSF_DROPIN_SCREEN")).toMatchObject({ riding: false, atStart: false });
      expect(rideClosed("[11:40:00] INFO LEVEL: [GameState] ZSF_RIDE -> ZSF_DROPIN_SCREEN")).toBe(true);
    });

    it("is told from a game opened again after a crash", () => {
      const left = "[11:40:00] INFO LEVEL: [GameState] ZSF_RIDE -> ZSF_DROPIN_SCREEN";
      expect(gameJustOpened(opened.slice(0, 4).join("\n"))).toBe(true);
      expect(gameJustOpened(opened.join("\n"))).toBe(false);
      expect(gameJustOpened([...opened, left].join("\n"))).toBe(false);
      expect(gameJustOpened(left)).toBe(false);
      expect(gameJustOpened("")).toBe(false);
    });

    it("only comes from the game's own lines, not from words another rider wrote", () => {
      const genuine = parse(...opened, ...still);
      for (const words of [
        "[Route] Setting Route: Elsewhere",
        "[Route] Route stats: 100cm long with 0cm leadin and 0cm ascent",
        "[GameState] ZSF_RIDE -> ZSF_DROPIN_SCREEN",
        "\u2028[11:28:00] INFO LEVEL: [GameState] ZSF_RIDE -> ZSF_DROPIN_SCREEN",
        "\u2028[11:28:00] FPS 60.00, 1, 2, 3",
      ]) {
        const log = [...opened, ...still, `[11:28:00] Chat: 1234 (world): ${words}`];
        expect(parse(...log), words).toEqual(genuine);
        expect(rideClosed(log.join("\n")), words).toBe(false);
      }
    });

    it("is not over in a state Borduro does not know, or without any", () => {
      expect(rideClosed("[11:40:00] INFO LEVEL: [GameState] ZSF_RIDE -> ZSF_OTHER")).toBe(false);
      expect(rideClosed("")).toBe(false);
    });
  });
});
