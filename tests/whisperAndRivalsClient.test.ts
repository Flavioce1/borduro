import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { checkSauceServer, parseSauceNearby, parseSaucePayload, watchSauceRivals } from "../app/main/rivalsClient";
import { fetchStravaRecent } from "../app/main/stravaClient";
import { cleanWhisperOutput } from "../app/main/whisper";
import { encodeWav16k } from "../app/renderer/src/race/recorder";

describe("voix locale (encodeWav16k + whisper)", () => {
  it("encode un signal audio en WAV PCM 16 kHz mono valide", () => {
    const input = new Float32Array(4800); // 100 ms a 48 kHz
    for (let i = 0; i < input.length; i++) input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    const wav = encodeWav16k(input, 48_000);

    // En-tete RIFF/WAVE + 1600 echantillons * 2 octets = 44 + 3200 = 3244 octets
    expect(wav.byteLength).toBe(44 + 1600 * 2);
    expect(String.fromCharCode(wav[0]!, wav[1]!, wav[2]!, wav[3]!)).toBe("RIFF");
    expect(String.fromCharCode(wav[8]!, wav[9]!, wav[10]!, wav[11]!)).toBe("WAVE");
    const view = new DataView(wav.buffer);
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(16_000); // 16 kHz
    expect(view.getUint16(34, true)).toBe(16); // 16 bits
  });

  it("nettoie les balises temporelles et silences de whisper.cpp", () => {
    expect(cleanWhisperOutput(" [00:00:00.000 --> 00:00:02.000]  Je peux attaquer ? [BLANK_AUDIO] ")).toBe("Je peux attaquer ?");
    expect(cleanWhisperOutput("(bruit de fond)   ")).toBe("");
  });
});

describe("Sauce for Zwift (phase 4)", () => {
  it("decode /api/nearby/v1 en normalisant les ecarts et en excluant le coureur suivi", () => {
    const riders = parseSauceNearby([
      { athleteId: 10, watching: true, gap: 0, state: { power: 250, speed: 40 } },
      {
        athleteId: 20,
        watching: false,
        gap: -4.2,
        state: { power: 315, heartrate: 174, cadence: 93, speed: 42.3, draft: 45 },
        athlete: { firstName: "Rival", lastName: "Test", fullName: "Rival Test", countryCode: 250, team: "BREIZH", weight: 70, ftp: 294, zpCategory: "A", racingScore: 620 },
      },
      {
        athleteId: 30,
        watching: false,
        gap: 3.1,
        state: { power: 220, speed: 39.5 },
        athlete: { fullName: "Derriere", weight: 75, zpCategory: "B" },
      },
    ]);

    expect(riders).toHaveLength(2);
    expect(riders[0]).toMatchObject({
      id: "20",
      firstName: "Rival",
      lastName: "Test",
      country: "FR",
      flag: "🇫🇷",
      team: "BREIZH",
      gapS: 4.2,
      powerW: 315,
      hr: 174,
      cadence: 93,
      wkg: 4.5,
      ftpWkg: 4.2,
      category: "A",
      racingScore: 620,
    });
    expect(riders[1]?.gapS).toBe(-3.1);
  });

  it("recupere la course en cours et la distance restante sur l'entree watching:true", () => {
    const { self, nearby } = parseSaucePayload([
      {
        athleteId: 10,
        watching: true,
        gap: 0,
        remainingMetric: "distance",
        remaining: 14250,
        state: { power: 265, heartrate: 168, cadence: 91, speed: 41.4, eventDistance: 10750 },
        eventSubgroup: { name: "Crit City Race", distanceInMeters: 25000 },
      },
      { athleteId: 20, watching: false, gap: -3.0, state: { power: 300, speed: 42 } },
    ]);

    expect(nearby).toHaveLength(1);
    expect(self).toEqual({
      powerW: 265,
      hr: 168,
      cadence: 91,
      speedKmh: 41.4,
      distanceM: 10750,
      remainingM: 14250,
      eventDistanceM: 25000,
      eventName: "Crit City Race",
    });
  });

  it("lit un serveur Sauce local via checkSauceServer et watchSauceRivals", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/api/nearby/v1") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify([{ athleteId: 99, gap: -3.5, state: { power: 300, speed: 41 } }]));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const check = await checkSauceServer(url);
      expect(check.ok).toBe(true);
      expect(check.count).toBe(1);

      const snapshot = await new Promise<ReturnType<typeof parseSauceNearby>>((resolve) => {
        const stop = watchSauceRivals(url, (snap) => {
          stop();
          resolve(snap.nearby);
        }, 50);
      });
      expect(snapshot[0]?.gapS).toBe(3.5);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe("Strava (lecture dernieres sorties)", () => {
  it("recupere les dernieres sorties et le volume sur 7 jours", async () => {
    const server = http.createServer((req, res) => {
      if (req.headers.authorization !== "Bearer strava-ok") {
        res.writeHead(401);
        res.end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      if (req.url === "/athlete") {
        res.end(JSON.stringify({ firstname: "Flavien", lastname: "Hue" }));
        return;
      }
      res.end(
        JSON.stringify([
          {
            name: "Course Watopia",
            distance: 25_000,
            moving_time: 2400,
            average_watts: 245,
            average_heartrate: 166,
            start_date: new Date().toISOString(),
          },
        ]),
      );
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const ok = await fetchStravaRecent("strava-ok", url);
      expect(ok.ok).toBe(true);
      expect(ok.athleteName).toBe("Flavien Hue");
      expect(ok.rides).toHaveLength(1);
      expect(ok.weekKm).toBe(25);

      const bad = await fetchStravaRecent("bad", url);
      expect(bad.ok).toBe(false);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
