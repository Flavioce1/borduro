import fs from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { phrase } from "../app/main/coachClient";
import { SettingsStore, type SecretCodec } from "../app/main/settingsStore";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((d) => fs.rm(d, { force: true, recursive: true })));
});

const codec: SecretCodec = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(plain, "utf8").toString("base64"),
  decrypt: (encoded) => Buffer.from(encoded, "base64").toString("utf8"),
};

describe("SettingsStore (chiffrement du jeton)", () => {
  it("chiffre le jeton sur disque et le relit en clair", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-settings-"));
    dirs.push(dir);
    const file = path.join(dir, "settings.json");

    const store = new SettingsStore(file, codec);
    store.update({ token: "secret-abonne-42" });

    const onDisk = await fs.readFile(file, "utf8");
    expect(onDisk).not.toContain("secret-abonne-42");
    expect(onDisk).toContain('"enc:');

    const reloaded = new SettingsStore(file, codec);
    expect(reloaded.get().token).toBe("secret-abonne-42");
  });

  it("relit un ancien fichier avec jeton en clair sans perte", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "coach-settings-"));
    dirs.push(dir);
    const file = path.join(dir, "settings.json");
    await fs.writeFile(file, JSON.stringify({ token: "ancien-jeton" }));

    const store = new SettingsStore(file, codec);
    expect(store.get().token).toBe("ancien-jeton");
  });
});

describe("coachClient (robustesse HTTP)", () => {
  it("renvoie le vrai code HTTP si un proxy renvoie du HTML au lieu de JSON", async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(502, { "content-type": "text/html" });
      res.end("<html><body>Bad Gateway</body></html>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const result = await phrase(
        { kind: "status", facts: { balancePercent: 75, cp: 220, profileLikelyLow: false } },
        { serverUrl: `http://127.0.0.1:${port}`, token: "abc" },
      );
      expect(result.error).toBe("Erreur 502");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
