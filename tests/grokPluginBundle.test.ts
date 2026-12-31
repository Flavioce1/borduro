import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { exportedRide } from "./fixtures/fitFile";

// The committed file, started as Grok Build starts it. After a change in the sources: npm run build:grok-plugin.
const plugin = path.resolve(import.meta.dirname, "..", "plugins", "grok");

let client: Client;
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-grok-bundle-"));
  // Copied alone into an empty folder: it must not need the packages of the repository.
  const server = path.join(root, "borduro-mcp.mjs");
  await fs.copyFile(path.join(plugin, "server", "borduro-mcp.mjs"), server);
  client = new Client({ name: "test", version: "1.0.0" });
  // Sends `initialize` and waits for the answer.
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [server], cwd: root }));
});
afterEach(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true, maxRetries: 5 });
});

it("starts over stdio, lists its tools and analyzes a ride", async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(plugin, ".grok-plugin", "plugin.json"), "utf8")) as { version: string };
  expect(client.getServerVersion()).toMatchObject({ name: "borduro", version: manifest.version });

  const { tools } = await client.listTools();
  expect(tools.map(({ name }) => name)).toEqual(["analyze_ride", "power_curve", "estimate_critical_power", "compare_rides"]);

  const file = path.join(root, "ride.fit");
  const powers = Array.from({ length: 60 }, (_, second) => (second < 30 ? 150 : 250));
  await fs.writeFile(file, exportedRide({ startS: Date.UTC(2026, 10, 20, 18) / 1000, powers }));
  const { content } = await client.callTool({ name: "analyze_ride", arguments: { path: file } });
  const [{ text }] = content as [{ text: string }];
  expect(JSON.parse(text)).toMatchObject({
    path: file,
    start_time: "2026-11-20T18:00:00.000Z",
    average_power_w: 200,
    best_efforts: [
      { duration_s: 5, power_w: 250 },
      { duration_s: 60, power_w: 200 },
    ],
  });
});
