// Starts a packaged Borduro and checks that it loads its own page, and that it cannot be used as a plain Node.js.
// Used by CI after packaging: node scripts/check-packaged-app.mjs dist/win-unpacked/Borduro.exe
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const PORT = 9337;
const START_TIMEOUT_MS = 60_000;

const [binary, ...args] = process.argv.slice(2);
if (!binary || !existsSync(binary)) {
  console.error(`No app at ${binary ?? "(missing path)"}.`);
  process.exit(1);
}

const work = mkdtempSync(path.join(tmpdir(), "borduro-check-"));
const marker = path.join(work, "ran-as-node");
const script = path.join(work, "script.cjs");
writeFileSync(script, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");`);

/** Address of the page the app shows, or null while it has none. */
async function shownPage() {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    return targets.find((t) => t.type === "page" && t.url && t.url !== "about:blank")?.url ?? null;
  } catch {
    return null;
  }
}

/** Runs the app until `done` answers true, it stops by itself or time runs out. */
async function run(appArgs, env, timeoutMs, done) {
  const child = spawn(binary, [...appArgs, ...args], { env: { ...process.env, ...env }, stdio: "inherit" });
  let stopped = false;
  const closed = new Promise((resolve) => child.once("exit", resolve).once("error", resolve)).then(() => (stopped = true));
  const deadline = Date.now() + timeoutMs;
  let ok = false;
  while (!ok && !stopped && Date.now() < deadline) {
    await sleep(500);
    ok = await done();
  }
  if (!stopped) child.kill();
  await Promise.race([closed, sleep(10_000)]);
  return ok;
}

let failure = null;
let page = null;
const loaded = await run(
  [`--remote-debugging-port=${PORT}`],
  // An installed app ignores this development address.
  { COACH_USER_DATA: path.join(work, "data"), ELECTRON_RENDERER_URL: "http://127.0.0.1:9/" },
  START_TIMEOUT_MS,
  async () => (page = await shownPage()) !== null,
);
if (!loaded) failure = "Borduro did not show its window.";
else if (!page.startsWith("file:") || !page.includes("app.asar")) failure = `Borduro shows ${page} instead of its own page.`;

if (!failure) {
  const ranAsNode = await run(
    [script],
    { COACH_USER_DATA: path.join(work, "data-node"), ELECTRON_RUN_AS_NODE: "1" },
    8_000,
    async () => existsSync(marker),
  );
  if (ranAsNode || existsSync(marker)) failure = "The app ran a script as plain Node.js: the Electron fuses are not set.";
}

try {
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
} catch {
  // Windows may still hold a file of the app that was just stopped; the folder is temporary anyway.
}
if (failure) {
  console.error(failure);
  process.exit(1);
}
console.log("App started on its own page; it does not run as plain Node.js.");
