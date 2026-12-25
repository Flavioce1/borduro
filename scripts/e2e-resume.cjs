const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow } = require("electron");

/**
 * A race that survives the app being killed. Run five times by scripts/run-e2e.mjs on the same data folder:
 * - window-crash: only the window's process dies in a race; the window comes back and offers the race, which goes on;
 * - crash: start a demo race, ask a question, wait for the autosave, then kill the app (SIGKILL, no clean exit);
 * - resume: the start screen offers the race, which resumes with its question and finishes into the review;
 * - interrupted: a race left hours ago is saved to the history as interrupted, its alert ready to rate;
 * - erase: the last session asked to erase the rider's data; the app starts as on the first day.
 */
const phase = process.env.E2E_RESUME_PHASE;
const userData = process.env.E2E_USER_DATA;
const progressFile = path.join(userData, "race-in-progress.json");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const server = http.createServer(async (req, res) => {
  if (req.method === "POST") {
    for await (const _chunk of req);
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
    res.write(`event: done\ndata: ${JSON.stringify({ text: "Simulated reply before the crash.", modelMs: 50 })}\n\n`);
    res.end();
    return;
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: true, plan: "pro", status: "active", perHour: 120, remainingThisHour: 118 }));
});

async function until(test, context, attempts = 300) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await test()) return;
    await pause(50);
  }
  throw new Error("Expected state not reached: " + context);
}

const readProgress = () => fs.readFile(progressFile, "utf8").then(JSON.parse, () => undefined);

async function writeSettings() {
  const file = path.join(userData, "settings.json");
  const current = await fs.readFile(file, "utf8").then(JSON.parse, () => ({}));
  await fs.writeFile(file, JSON.stringify({
    ...current,
    setupDone: true,
    language: "en",
    activitiesDir: process.env.E2E_ACTIVITIES_DIR,
    recentKm: current.recentKm ?? [23.5],
    aiMode: "server",
    serverUrl: `http://127.0.0.1:${server.address().port}`,
    token: "ui-test",
    voiceEnabled: false,
    alertsEnabled: false,
  }));
}

/** A race saved five hours ago, on a ride the game no longer records: too old to resume. */
async function writeStaleRace() {
  const savedAtMs = Date.now() - 5 * 3600_000;
  const startedAtMs = savedAtMs - 30 * 60_000;
  await fs.writeFile(progressFile, JSON.stringify({
    version: 1,
    savedAtMs,
    journal: {
      date: new Date(startedAtMs).toISOString(),
      source: "sensors",
      raceDistanceM: 30000,
      summary: { durationS: 1800, avgPower: 236, minBalancePercent: 22, gapS: 0 },
      exchanges: [{ atS: 600, question: "how am I doing?", quickText: "Reserve 64%: steady." }],
      alerts: [{ atS: 1500, rule: "reserve-below-25", text: "Reserve under 25%. Stay under 262 W to the finish." }],
    },
    resume: {
      startedAtMs,
      mode: "race",
      raceDistanceM: 30000,
      source: { kind: "sensors" },
      model: { cp: 250, wPrime: 20000 },
      session: { balanceJ: 4400, minBalanceJ: 4400, totalJ: 424800, ridingS: 1800, gapS: 0, durationS: 1800, lastT: 2000 },
      balanceAtMs: savedAtMs,
      rideStartMs: startedAtMs - 120000,
      startDistanceM: 800,
      correctionM: 0,
      remainingM: 11800,
      notes: [],
    },
  }));
}

async function run() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.COACH_USER_DATA = userData;
  process.env.COACH_DEMO_RIDE = "latest";
  process.env.COACH_DEMO_SPEED = "60";
  await writeSettings();
  if (phase === "interrupted") await writeStaleRace();
  if (phase === "erase") {
    assert.ok((await fs.readdir(path.join(userData, "courses"))).length > 0, "races to erase");
    await fs.writeFile(path.join(userData, "erase-requested"), "");
  }

  await import(pathToFileURL(path.resolve("out/main/index.js")).href);
  await until(() => BrowserWindow.getAllWindows()[0]?.webContents.getURL().endsWith("index.html"), "Electron window");
  const win = BrowserWindow.getAllWindows()[0];
  win.webContents.setBackgroundThrottling(false);
  const evaluate = (source) => win.webContents.executeJavaScript(source, true);
  const button = (label) => {
    const wanted = JSON.stringify(label);
    return evaluate(`(() => {
      const match = [...document.querySelectorAll("button")].find((item) => item.offsetWidth && (item.textContent.trim().startsWith(${wanted}) || (item.getAttribute("aria-label") || "").startsWith(${wanted})));
      if (!match || match.disabled) return false;
      match.click();
      return true;
    })()`);
  };
  const text = () => evaluate("document.body.innerText");
  const waitText = (content) => until(async () => (await text()).includes(content), content);

  const finishRace = async () => {
    assert.ok(await button("Finish"));
    await waitText("Confirm");
    await pause(600); // The app ignores a second click that comes too soon after the first.
    assert.ok(await button("Confirm"));
    await waitText("Race review");
  };

  if (phase === "crash" || phase === "window-crash") {
    await until(() => evaluate('!!document.querySelector("main form button[type=submit]") && !document.querySelector("main form button[type=submit]").disabled'), "race ready");
    assert.ok(await button("Start the race"));
    await waitText("Demo ×60");
    await until(() => evaluate('document.querySelector(".race-shell header .metric-value").textContent !== "—km"'), "remaining distance");
    assert.ok(await button("Attack?"));
    await waitText("Simulated reply before the crash.");
    // The answer is saved at once; wait for a save that also holds the distance to go.
    await until(async () => {
      const saved = await readProgress();
      return saved?.journal.exchanges[0]?.text === "Simulated reply before the crash." && saved.resume.remainingM > 0 && saved.resume.session.lastT > 0;
    }, "autosave with the answer");
    if (phase === "window-crash") {
      assert.ok(win.isAlwaysOnTop(), "race window above the game");
      win.webContents.forcefullyCrashRenderer();
      await until(() => evaluate('!!document.querySelector("[data-testid=race-in-progress]")').catch(() => false), "race offered after the window crashed", 400);
      assert.ok(!win.isAlwaysOnTop(), "the start screen is a normal window again");
      await until(() => button("Resume"), "resume enabled");
      await waitText("Race resumed.");
      await waitText("Simulated reply before the crash.");
      // The race can no longer be written (a folder stands in its place): the race window says so, then takes it back.
      await fs.rm(progressFile);
      await fs.mkdir(progressFile);
      assert.ok(await button("Attack?"));
      await waitText("This race is not being saved");
      await fs.rmdir(progressFile);
      await until(async () => !(await text()).includes("This race is not being saved"), "saving again", 400);
      await finishRace();
      await until(async () => (await readProgress()) === undefined, "race in progress removed at the finish");
      console.log("Electron E2E (window crash) passed: the window came back, the race was offered, resumed and finished.");
      return;
    }
    // No clean exit: the app is killed as a crash would.
    await fs.writeFile(path.join(userData, "e2e-killed"), "");
    process.kill(process.pid, "SIGKILL");
    return;
  }

  if (phase === "resume") {
    const saved = await readProgress();
    assert.ok(saved, "the killed race is still on disk");
    await until(() => evaluate('!!document.querySelector("[data-testid=race-in-progress]")'), "race in progress offered", 400);
    const offer = await evaluate('document.querySelector("[data-testid=race-in-progress]").innerText');
    assert.match(offer, /Resume the race in progress, [\d.]+ km to go/);
    assert.match(offer, /1 question/);
    // Trying the demo in between touches neither the race left nor its offer.
    const before = await fs.readFile(progressFile, "utf8");
    assert.ok(await button("Try a demo"));
    await waitText("Demo · made-up race");
    await pause(2500);
    assert.ok(await button("Finish"));
    await waitText("Confirm");
    await pause(600);
    assert.ok(await button("Confirm"));
    await waitText("Demo review");
    assert.equal(await fs.readFile(progressFile, "utf8"), before, "the race left is untouched by the demo");
    assert.ok(await button("Leave the demo"));
    await until(() => button("Resume"), "resume enabled");
    await waitText("Demo ×60");
    await waitText("Race resumed.");
    // The answer from before the crash is back on the coach stage, without being asked again.
    await waitText("Simulated reply before the crash.");
    const clock = await evaluate('[...document.querySelectorAll(".race-shell header .metric-value")].at(-1).textContent');
    assert.notEqual(clock, "0:00", "the race clock carries on");
    await finishRace();
    await waitText("“can I attack?”");
    assert.ok(await button("Useful"));
    await waitText("rated useful");
    await until(async () => (await readProgress()) === undefined, "race in progress removed at the finish");
    console.log("Electron E2E (resume) passed: demo race killed, offered on relaunch, resumed with its answer, finished.");
    return;
  }

  if (phase === "interrupted") {
    await until(() => evaluate('!!document.querySelector("[data-testid=race-interrupted]")'), "interrupted notice", 400);
    await waitText("It is saved in the history as interrupted.");
    assert.ok(!(await evaluate('!!document.querySelector("[data-testid=race-in-progress]")')), "a stale race is not offered");
    assert.ok(await button("Review it"));
    await until(() => evaluate('!!document.querySelector("[data-testid=interrupted-note]")'), "interrupted note in the review");
    await waitText("Zwift live · 30.0 km target · Interrupted");
    await waitText("“how am I doing?”");
    await until(() => evaluate('!!document.querySelector(".advice-item[data-alert-rule=reserve-below-25]")'), "alert to rate");
    await evaluate('document.querySelector(".advice-item[data-alert-rule=reserve-below-25] button").click()');
    await waitText("1 of 1 rated useful");
    assert.equal(await readProgress(), undefined, "the stale race left progress");
    console.log("Electron E2E (interrupted) passed: a stale race is saved as interrupted and rated in the review.");
    return;
  }
  if (phase === "erase") {
    await waitText("Step 1 of 9");
    const left = await fs.readdir(userData);
    for (const name of ["settings.json", "courses", "erase-requested"]) assert.ok(!left.includes(name), `${name} erased`);
    console.log("Electron E2E (erase) passed: the rider's data is gone and the first-time setup is back.");
    return;
  }
  throw new Error(`Unknown phase ${phase}`);
}

run().then(() => {
  server.close();
  app.exit(0);
}, (error) => {
  console.error(error);
  server.close();
  app.exit(1);
});
