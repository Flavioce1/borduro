import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createServer } from "../plugins/grok/src/server";
import { exportedRide } from "./fixtures/fitFile";

let client: Client;
let root: string;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-grok-server-"));
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "1.0.0" });
  await createServer().connect(theirs);
  await client.connect(ours);
});
afterEach(async () => {
  await client.close();
  await fs.rm(root, { recursive: true, force: true });
});

it("lists the four tools, read-only, each argument described", async () => {
  const { tools } = await client.listTools();
  expect(tools.map(({ name, inputSchema }) => [name, inputSchema.required])).toEqual([
    ["analyze_ride", ["path"]],
    ["power_curve", ["paths"]],
    ["estimate_critical_power", ["paths"]],
    ["compare_rides", ["paths"]],
  ]);
  for (const { annotations, inputSchema } of tools) {
    expect(annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    for (const property of Object.values(inputSchema.properties ?? {})) expect(property).toHaveProperty("description");
  }
});

it("answers a call, and refuses more than 200 files", async () => {
  const file = path.join(root, "ride.fit");
  await fs.writeFile(file, exportedRide({ startS: Date.UTC(2026, 10, 20, 18) / 1000, powers: [200, 200, 200] }));
  const { content } = await client.callTool({ name: "analyze_ride", arguments: { path: file } });
  const [{ text }] = content as [{ text: string }];
  expect(JSON.parse(text)).toMatchObject({ path: file, average_power_w: 200 });

  // The refusal is an error answer or a protocol error, depending on the version of the SDK.
  const tooMany = client.callTool({ name: "compare_rides", arguments: { paths: Array.from({ length: 201 }, () => file) } });
  expect(await tooMany.then(({ isError }) => isError, () => true)).toBe(true);
});
