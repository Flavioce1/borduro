// Installs, starts, updates and uninstalls Borduro as a rider does on Windows, then tries the portable version.
// Used by CI after packaging, on a machine thrown away afterwards: node scripts/check-windows-install.mjs dist
// It uses the real data folder (%APPDATA%\borduro), so it refuses to run anywhere else than in CI.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

if (process.platform !== "win32" || !process.env.CI) {
  console.error("This check installs and removes Borduro: it only runs on a Windows CI machine.");
  process.exit(1);
}

const dist = path.resolve(process.argv[2] ?? "dist");
const built = (pattern) => {
  const name = fs.readdirSync(dist).find((file) => pattern.test(file));
  assert.ok(name, `no ${pattern} in ${dist}`);
  return path.join(dist, name);
};
const setup = built(/-windows-setup\.exe$/);
const portable = built(/-windows-portable\.exe$/);
const { version } = JSON.parse(fs.readFileSync("package.json", "utf8"));

const PORT = 9338;
const KEY = "sk-check-1234567890";
const data = path.join(process.env.APPDATA, "borduro");
const settingsFile = path.join(data, "settings.json");
// Everything that has ever broken a path: an apostrophe, spaces, accents, a hash, a percent sign, another alphabet.
const home = path.join(fs.realpathSync.native(os.tmpdir()), "O'Brien été #1 100% 東京");
const folder = path.join(home, "borduro");
const app = path.join(folder, "Borduro.exe");

const started = Date.now();
const step = (text) => console.log(`${((Date.now() - started) / 1000).toFixed(0).padStart(4)} s  ${text}`);

async function until(test, what, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Not reached in ${timeoutMs / 1000} s: ${what}`);
    await sleep(200);
  }
}

/** Runs a program to its end; answers its exit code. */
const runToEnd = (file, args = []) =>
  new Promise((resolve, reject) => {
    // Verbatim: the installer reads what follows /D= to the end of the line, without quotes.
    const child = spawn(file, args, { stdio: "ignore", windowsVerbatimArguments: true });
    const timer = setTimeout(() => reject(new Error(`${path.basename(file)} still runs after 2 minutes`)), 120_000);
    child.once("error", reject);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });

/** Starts Borduro and waits for its page. */
async function start(file) {
  const child = spawn(file, [`--remote-debugging-port=${PORT}`], { stdio: "ignore" });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  const target = await until(
    async () => {
      const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => []);
      return list.find((t) => t.type === "page" && t.url.startsWith("file:"));
    },
    "Borduro's window",
    90_000,
  );
  assert.match(target.url, /app\.asar\/out\/renderer\/index\.html/);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("no debugger connection"));
  });
  let id = 0;
  const evaluate = (expression) =>
    new Promise((resolve, reject) => {
      const call = ++id;
      const timer = setTimeout(() => reject(new Error(`no answer from the page to ${expression}`)), 60_000);
      const onMessage = ({ data: text }) => {
        const reply = JSON.parse(text);
        if (reply.id !== call) return;
        clearTimeout(timer);
        socket.removeEventListener("message", onMessage);
        const { result, exceptionDetails } = reply.result ?? {};
        if (exceptionDetails) reject(new Error(exceptionDetails.exception?.description ?? "error in the page"));
        else resolve(result?.value);
      };
      socket.addEventListener("message", onMessage);
      socket.send(JSON.stringify({ id: call, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  await until(() => evaluate("Boolean(window.coach) && document.body?.innerText.length > 20"), "Borduro's page");
  return { child, exited, evaluate };
}

/** Closes the window as its close button does, and waits for the end of the app. */
async function close({ child, exited }) {
  spawnSync("taskkill", ["/IM", "Borduro.exe"]);
  const code = await Promise.race([exited, sleep(20_000).then(() => "still running")]);
  if (code !== 0) child.kill();
  assert.equal(code, 0, "Borduro closes by itself");
}

const powershell = (command) =>
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${command}`], { encoding: "utf8" })
    .stdout.trim();
const uninstallEntries = () =>
  powershell("Get-ItemProperty HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* -ErrorAction SilentlyContinue | ? DisplayName -like 'Borduro*' | % { $_.DisplayName }")
    .split(/\r?\n/)
    .filter(Boolean);
/** What Borduro's shortcuts start, on the desktop and in the Start menu. */
const shortcuts = () =>
  powershell("$shell = New-Object -ComObject Shell.Application; 'Desktop', 'Programs' | % { $shell.Namespace([Environment]::GetFolderPath($_)).ParseName('Borduro.lnk') } | ? { $_ } | % { $_.GetLink.Path }")
    .split(/\r?\n/)
    .filter(Boolean);
const speechEngine = "window.coach.whisperStatus({ recheck: true }).then((status) => status.state)";
const shownKey = "window.coach.getSettings().then((s) => [s.anthropicKey, s.weightKg, s.unreadableKeys ?? null])";

try {
  assert.equal(await runToEnd(setup, ["/S", `/D=${folder}`]), 0);
  step("installed");
  assert.deepEqual(shortcuts(), [app, app]);
  assert.deepEqual(uninstallEntries(), [`Borduro ${version}`]);
  const updaterCopy = path.join(process.env.LOCALAPPDATA, "borduro-updater");
  assert.ok(!fs.existsSync(updaterCopy), "the installer leaves no copy of itself");

  let borduro = await start(app);
  assert.equal(await borduro.evaluate(speechEngine), "needs-model", "the bundled speech engine starts");
  assert.equal(await borduro.evaluate("navigator.permissions.query({ name: 'microphone' }).then((p) => p.state)"), "granted");
  await borduro.evaluate(`window.coach.setSettings({ anthropicKey: ${JSON.stringify(KEY)}, weightKg: 71.5 })`);
  await close(borduro);
  const saved = fs.readFileSync(settingsFile, "utf8");
  assert.match(JSON.parse(saved).anthropicKey, /^enc:/, "the key is encrypted on disk");
  assert.ok(!saved.includes(KEY));
  borduro = await start(app);
  const kept = await borduro.evaluate(shownKey);
  assert.deepEqual(kept.slice(1), [71.5, null]);
  assert.match(kept[0], /^•+$/, "the key is read back after a restart");
  step("started, key encrypted and read back");

  // An update is the installer again. Borduro runs: the installer closes it, without killing it.
  const oldFile = path.join(folder, "resources", "left-by-the-old-version");
  fs.writeFileSync(oldFile, "");
  assert.equal(await runToEnd(setup, ["/S"]), 0);
  assert.equal(await Promise.race([borduro.exited, sleep(1000)]), 0, "the installer lets Borduro close by itself");
  assert.ok(!fs.existsSync(oldFile), "the update removes the old version");
  assert.deepEqual(uninstallEntries(), [`Borduro ${version}`]);
  borduro = await start(app);
  assert.deepEqual(await borduro.evaluate(shownKey), kept);
  step("updated while it ran, settings and key kept");

  assert.equal(await runToEnd(path.join(folder, "Uninstall Borduro.exe"), ["/S", "/currentuser"]), 0);
  // The uninstaller goes on from a copy of itself.
  await until(() => !fs.existsSync(folder), "the app's folder removed");
  await until(() => uninstallEntries().length === 0, "no entry left in the installed apps");
  assert.deepEqual(shortcuts(), []);
  assert.ok(fs.existsSync(settingsFile), "the rider's data stays");
  step("uninstalled while it ran, the rider's data kept");

  const copy = path.join(home, path.basename(portable));
  fs.copyFileSync(portable, copy);
  borduro = await start(copy);
  assert.deepEqual(await borduro.evaluate(shownKey), kept, "the portable version reads the same settings and key");
  // Started again: the second one steps aside, and must not take the files of the first one with it.
  assert.equal(await runToEnd(copy), 0);
  assert.equal(await borduro.evaluate(speechEngine), "needs-model", "the first one keeps its speech engine");
  await close(borduro);
  step("portable version started twice");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  spawnSync("taskkill", ["/F", "/IM", "Borduro.exe"]);
}
// The timers still waiting would keep this script alive.
process.exit();
