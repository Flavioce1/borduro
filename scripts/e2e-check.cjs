const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain } = require("electron");

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = "2026-01-03T16:39:44.000Z";
let phraseRequests = 0;
/** Requests received by the coach server, to check what leaves the computer. */
const phrased = [];

const server = http.createServer(async (req, res) => {
  if (req.headers.authorization !== "Bearer ui-test") {
    res.writeHead(401);
    res.end(JSON.stringify({ error: "Unknown token" }));
    return;
  }
  if (req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const message = JSON.parse(raw);
    assert.ok(message.facts);
    phrased.push(message);
    phraseRequests++;
    if ((req.headers.accept || "").includes("text/event-stream")) {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
      res.write(`event: delta\ndata: ${JSON.stringify({ delta: "Simulated reply " })}\n\n`);
      await pause(80);
      res.write(`event: delta\ndata: ${JSON.stringify({ delta: "via streaming." })}\n\n`);
      await pause(80);
      res.write(`event: done\ndata: ${JSON.stringify({ text: "Simulated reply for the UI test.", modelMs: 160 })}\n\n`);
      res.end();
      return;
    }
    await pause(200);
  }
  if (req.method === "GET") await pause(200);
  res.setHeader("content-type", "application/json");
  res.end(
    JSON.stringify(
      req.method === "POST"
        ? { text: "Simulated reply for the UI test." }
        : { ok: true, plan: "pro", status: "active", perHour: 120, remainingThisHour: 118 },
    ),
  );
});

/** Local model server speaking the OpenAI format, like Ollama or LM Studio ("Local AI" mode). */
let localRequests = 0;
const localModel = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/v1/models") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ object: "list", data: [{ id: "tiny-coach:1b" }, { id: "other:3b" }] }));
    return;
  }
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = JSON.parse(raw);
  assert.equal(req.url, "/v1/chat/completions");
  assert.equal(body.model, "tiny-coach:1b");
  assert.equal(req.headers.authorization, undefined);
  localRequests++;
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const content of ["<think>reasoning</think>", "Local answer ", "from your model."]) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
    await pause(30);
  }
  res.end("data: [DONE]\n\n");
});

async function until(test, context, attempts = 160) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (await test()) return;
    await pause(50);
  }
  throw new Error("Expected state not reached: " + context);
}

async function run() {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "coach-e2e-"));
  try {
    process.env.COACH_USER_DATA = userData;
    // Hidden demo: plays back the newest ride of the folder (made-up rides, see run-e2e.mjs) so the race screen
    // runs without sensors.
    process.env.COACH_DEMO_RIDE = "latest";
    process.env.COACH_DEMO_SPEED = "60";
    await fs.mkdir(path.join(userData, "courses"), { recursive: true });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await new Promise((resolve) => localModel.listen(0, "127.0.0.1", resolve));
    await fs.writeFile(path.join(userData, "settings.json"), JSON.stringify({
      setupDone: false,
      language: "en",
      activitiesDir: process.env.E2E_ACTIVITIES_DIR,
      recentKm: [23.5, 42],
      serverUrl: `http://127.0.0.1:${server.address().port}`,
      token: "ui-test",
      voiceEnabled: false,
    }));
    await fs.writeFile(path.join(userData, "courses", "old.json"), JSON.stringify({
      date: stamp,
      source: "sensors",
      raceDistanceM: 23500,
      summary: { durationS: 3170, avgPower: 218, minBalancePercent: 31, gapS: 0 },
      exchanges: [{ atS: 1301, question: "How am I doing?", quickText: "Advice already saved.", useful: true }],
    }));
    await fs.writeFile(path.join(userData, "courses", "older.json"), JSON.stringify({
      date: "2026-01-02T18:00:00.000Z",
      source: "sensors",
      raceDistanceM: 42000,
      summary: { durationS: 4300, avgPower: 205, minBalancePercent: 12, gapS: 0 },
      exchanges: [],
    }));
    // Journal of the former FIT replay mode: kept on disk, left out of the history.
    await fs.writeFile(path.join(userData, "courses", "replayed.json"), JSON.stringify({
      date: "2026-01-01T10:00:00.000Z",
      source: "replay 2025-12-31-10-00-00.fit",
      raceDistanceM: 20000,
      summary: { durationS: 2400, avgPower: 230, minBalancePercent: 40, gapS: 0 },
      exchanges: [],
    }));
    await fs.writeFile(path.join(userData, "courses", "damaged.json"), "{");
    // A connected Strava account whose ride names are far wider than the profile's side column:
    // the responsive phase checks that they truncate instead of pushing the page sideways.
    const now = Date.now();
    await fs.writeFile(path.join(userData, "strava.json"), JSON.stringify({
      clientId: "1", clientSecret: "e2e", lastSyncMs: now,
      account: { clientId: "1", clientSecret: "e2e", accessToken: "e2e", refreshToken: "e2e", expiresAt: Math.floor(now / 1000) + 86400, scope: "activity:read_all" },
      rides: [
        "Zwift - Race: Stage 2 - ZRacing - Watopia Islands - The Classic (D) with a very long title that never wraps",
        "Zwift - Easy spin after the ZRacing race, The Classic (Côte de Granit Rose), with the club",
      ].map((name, i) => ({
        id: `e2e-${i}`, name, startMs: now - (i + 1) * 86400000, startLocalMs: now - (i + 1) * 86400000,
        distanceKm: 30, movingMin: 60, virtual: true, measuredPower: true, avgPowerW: 210, complete: true,
        curve: [{ windowS: 5, watts: 880 }, { windowS: 60, watts: 380 }, { windowS: 300, watts: 270 }, { windowS: 1200, watts: 220 }],
      })),
    }));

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
    const waitText = (content) =>
      until(() => evaluate(`document.body.innerText.toLocaleLowerCase("en").includes(${JSON.stringify(content.toLocaleLowerCase("en"))})`), content);
    const setField = (selector, value, kind = "HTMLInputElement") => evaluate(`{
      const el = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(${kind}.prototype, "value").set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event(${JSON.stringify(kind === "HTMLSelectElement" ? "change" : "input")}, { bubbles: true }));
    }`);
    // The app ignores a second click that comes too soon after the first: a double click is not a decision.
    const confirm = async (label) => {
      await waitText(label);
      await pause(600);
      assert.ok(await button(label));
    };
    const checkFit = async (label, checkHeight = false) => {
      const size = await evaluate(`({ width: innerWidth, height: innerHeight, room: document.documentElement.scrollWidth, content: document.documentElement.scrollHeight })`);
      assert.ok(size.room <= size.width, `${label} overflows horizontally: ${JSON.stringify(size)}`);
      if (checkHeight) assert.ok(size.content <= size.height + 2, `${label} overflows vertically: ${JSON.stringify(size)}`);
    };

    // 1. Setup wizard: the language applies at once, the Zwift folder is found, then every step up to the summary
    await waitText("First-time setup");
    await waitText("Step 1 of 9");
    assert.ok(await button("Français"));
    await waitText("Première installation");
    assert.ok(await button("English"));
    await waitText("First-time setup");

    // 1b. The demo, before anything is set up: no rides, no sensor. It says it is one and leaves nothing on disk.
    assert.ok(await button("Try a demo"));
    await waitText("Demo · made-up race");
    await waitText("This is a demo");
    await until(() => win.getContentBounds().width === 352, "floating window (demo)");
    await until(() => evaluate('!!document.querySelector(".relief")'), "relief strip (demo)");
    await checkFit("demo", true);
    assert.ok(await button("Status?"));
    await waitText("Reserve 100%");
    assert.ok(await button("Finish"));
    await confirm("Confirm");
    await waitText("Demo review");
    await waitText("Nothing of it is saved");
    assert.ok(!(await evaluate('/Open history|rated useful|blow up/i.test(document.body.innerText)')), "a demo is neither rated nor kept");
    assert.ok(!(await evaluate('!!document.querySelector("nav")')), "the demo gives no way around the setup");
    await until(() => win.getBounds().width === 1060, "size restored (demo)");
    assert.deepEqual((await fs.readdir(userData)).filter((name) => name.startsWith("race-in-progress")), [], "no race in progress from the demo");
    assert.equal((await fs.readdir(path.join(userData, "courses"))).length, 4, "no journal from the demo");
    assert.ok(await button("Leave the demo"));
    await waitText("Step 1 of 9");
    assert.equal(phraseRequests, 0, "a new installation has no AI: the demo asks nobody to phrase its answers");
    assert.ok(await button("Continue"));
    await waitText("Step 2 of 9");
    await until(() => evaluate('/[0-9]+ FIT rides?/.test(document.querySelector("main [role=status]")?.textContent ?? "")'), "FIT folder");
    for (let step = 3; step <= 9; step++) {
      assert.ok(await button("Continue"), `continue to step ${step}`);
      await waitText(`Step ${step} of 9`);
      if (step === 6) {
        // No AI by default, so nothing to fill in or test; the rest of this check talks to the fake server.
        assert.equal(await evaluate('document.querySelector("#setup-ai-mode").value'), "none");
        assert.ok(!(await button("Save and test")), "nothing to test without an AI");
        await setField("#setup-ai-mode", "server", "HTMLSelectElement");
        await waitText("Server URL");
        assert.ok(await button("Save and test"));
        await until(() => evaluate('!document.body.innerText.includes("Testing the server")'), "server test");
      }
    }
    await waitText("Server reachable");
    await checkFit("setup summary");
    assert.ok(await button("Build my profile"));
    await waitText("Critical power");
    await checkFit("start", true);
    // The same window leaves a smaller page on Windows: 16 px go to its borders, 39 px to its title bar. Checked here too,
    // in both languages, since the check on Windows itself only starts once the installers are built.
    const normal = win.getBounds();
    win.setContentSize(1044, 751);
    await until(() => evaluate("innerWidth === 1044 && innerHeight === 751"), "page size of Windows");
    await checkFit("start at the size of Windows", true);
    assert.ok(await button("Settings"));
    assert.ok(await button("Français"));
    await waitText("Réglages");
    assert.ok(await button("Départ"));
    await waitText("Puissance critique");
    await checkFit("start in French at the size of Windows", true);
    assert.ok(await button("Réglages"));
    assert.ok(await button("English"));
    await waitText("Appearance and racing");
    assert.ok(await button("Start"));
    await waitText("Critical power");
    win.setBounds(normal);
    await until(() => win.getBounds().width === 1060, "size restored (start)");

    // 2. Profile + SVG power curve
    assert.ok(await button("View profile"));
    await waitText("Best efforts");
    assert.ok(await evaluate('!!document.querySelector("main svg[role=img]")'), "SVG power curve");
    await waitText("Recent activity (7 days)");
    await checkFit("profile");

    // 3. Settings: System/Light/Dark theme + weight + voice + Whisper + rivals + Strava + server test
    assert.ok(await button("Settings"));
    await waitText("Appearance and racing");
    await waitText("Voice input");
    await waitText("Live rivals");
    await evaluate('document.querySelector("#voice-enabled").click()');
    await until(() => evaluate(`!!document.querySelector('#voice-name option[value="neural:pocket-alba"]')`), "English Pocket voice");
    assert.equal(await evaluate('document.querySelector("#voice-name").value'), "");
    assert.equal(await evaluate('document.querySelector("#voice-name").innerText.includes("Estelle")'), false);
    assert.equal(await evaluate('(async () => (await window.coach.neuralVoiceStatus()).models["pocket-en"].model)()'), "missing");
    await evaluate('document.querySelector("#voice-enabled").click()');
    await waitText("Strava");
    assert.ok(await button("Dark"));
    await until(() => evaluate('document.documentElement.dataset.theme === "dark"'), "global dark theme");
    assert.ok(await button("Light"));
    await until(() => evaluate('!document.documentElement.dataset.theme'), "global light theme");
    await evaluate(`{
      const w = document.querySelector("#weight");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(w, "72");
      w.dispatchEvent(new Event("input", { bubbles: true }));
    }`);
    assert.ok(await button("Save and test"));
    await until(() => evaluate('!!document.querySelector("main .ui-spn")'), "AffectUI spinner during the server test");
    await waitText("token accepted");
    await waitText("118/120");

    // Own AI: a local model answers the sample question, without the Borduro server
    await setField("#settings-ai-mode", "local", "HTMLSelectElement");
    await waitText("nothing leaves it");
    await setField("#settings-ai-base-url", `http://127.0.0.1:${localModel.address().port}/v1/`);
    await setField("#settings-ai-model", "tiny-coach:1b");
    assert.ok(await button("Save and ask a test question"));
    await waitText("Local answer from your model.");
    await waitText("2 models available");
    assert.ok(!(await evaluate('document.body.innerText.includes("reasoning")')), "a reasoning model's thinking stays hidden");
    assert.equal(localRequests, 1);
    await setField("#settings-ai-mode", "server", "HTMLSelectElement");
    await waitText("Server URL");
    await evaluate('[...document.querySelectorAll("button[type=submit]")].find((b) => b.offsetWidth && b.textContent.trim() === "Save").click()');
    await waitText("Settings saved.");

    // The coach speaks first: on by default, switched off here so the questions below are not interrupted
    // (phase 4c turns it back on). A handlebar remote key, pressed in the key field, is checked and saved at once.
    await waitText("The coach speaks first");
    assert.equal(await evaluate('document.querySelector("#alerts-enabled").getAttribute("aria-checked")'), "true");
    await evaluate('document.querySelector("#alerts-enabled").click()');
    await until(() => evaluate('document.querySelector("#alerts-enabled").getAttribute("aria-checked") === "false"'), "alerts off");
    await waitText("Handlebar remote");
    await evaluate('document.querySelector("#remote-voice-capture").click()');
    await waitText("Esc to cancel");
    await evaluate('document.querySelector("#remote-voice-capture").dispatchEvent(new KeyboardEvent("keydown", { key: "F19", code: "F19", bubbles: true }))');
    await waitText("Ready. During a race, this key goes to Borduro only.");
    await until(() => evaluate('document.querySelector("[data-remote-role=remote-voice] kbd")?.textContent === "F19"'), "remote key shown");
    assert.ok(!globalShortcut.isRegistered("F19"), "the remote key is held only during a race");

    // Diagnostics: the trainer grade and the estimate from power wait for a sensor, never show a made-up value
    assert.ok(await button("Sensor diagnostics"));
    await waitText("Trainer grade");
    await waitText("Connect a smart trainer to listen for the grade it receives.");
    await waitText("Estimated from power");
    await waitText("Waiting for power.");
    await checkFit("diagnostics");
    assert.ok(await button("Back to settings"));
    await waitText("Appearance and racing");

    // Check W/kg in the profile
    assert.ok(await button("Profile"));
    await waitText("W/kg");

    // 4. Race (hidden demo source) + dark mode + question with a duration + Finish confirmation
    assert.ok(await button("Start"));
    assert.ok(!(await evaluate('document.body.innerText.includes("replay")')), "no replay mode on the start screen");
    await until(() => evaluate('!document.querySelector("main form button[type=submit]").disabled'), "race ready");
    assert.ok(await button("Start the race"));
    await waitText("Demo ×60");
    await until(() => win.getContentBounds().width === 352, "floating window");
    assert.ok(globalShortcut.isRegistered("F19"), "remote key held during the race");
    assert.ok(win.isAlwaysOnTop());
    await until(() => evaluate('document.querySelector(".race-shell header .metric-value").textContent !== "—km"'), "remaining distance");

    assert.ok(await evaluate('document.activeElement?.matches("main[aria-label]")'), "the keyboard starts in the race window");

    // Dark theme toggle, Peloton + My data panel, and pause
    assert.ok(await button("Switch to dark theme"));
    await until(() => evaluate('document.querySelector("[data-theme=dark]") !== null'), "dark theme active");
    assert.ok(await evaluate(`(() => { const b = document.querySelector('button[aria-label*="Show the Nearby riders"]'); b?.click(); return !!b; })()`));
    await waitText("My data");
    await waitText("Nearby riders");
    await waitText("Lucas Moreau");
    assert.ok(await button("Analyze peloton"));
    await until(() => phraseRequests === 1, "peloton analysis sent");
    assert.ok(await evaluate(`(() => { const b = document.querySelector('button[aria-label*="Hide the Nearby riders"]'); b?.click(); return !!b; })()`));
    await until(() => win.getContentBounds().width === 352, "window collapsed");

    // Attack question + free question with a duration + rivals (Phase 4) + mic button (Phase 2)
    assert.ok(await evaluate('!!document.querySelector("button[aria-label*=voice]")'), "mic button present");
    assert.ok(await button("Attack?"));
    await waitText("Simulated reply");
    assert.ok(await evaluate('["go", "partial", "no"].includes(document.querySelector(".coach-stage").dataset.verdict)'));
    // A screen reader hears the verdict and the whole sentence once, not the words as they arrive.
    await until(() => evaluate('/^(Yes|Partly|No)/.test(document.querySelector("[data-testid=advice-announcement]").textContent)'), "verdict announced");
    assert.equal(await evaluate('document.querySelector(".coach-text").closest("[aria-live], [role=status]")'), null);
    await checkFit("race", true);

    assert.ok(await button("Other"));
    await until(() => evaluate('document.activeElement?.id === "question"'), "focus on the question");
    await waitText("Bridge?");
    assert.ok(await button("Bridge?"));
    await until(() => phraseRequests === 3, "bridge question (rivals) sent");

    assert.ok(await button("Other"));
    await until(() => evaluate('document.activeElement?.id === "question"'), "focus on the question (2)");
    await evaluate(`{
      const input = document.querySelector("#question");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "+80 W for 2 min?");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }`);
    await until(() => button("Send"), "question with a duration");

    // Finishing requires a confirmation
    assert.ok(await button("Finish"));
    await confirm("Confirm");
    await waitText("Race review");
    await waitText("Did the coach make you blow up?");
    assert.ok(await button("No"));
    assert.ok(await button("Useful"));
    await waitText("rated useful");
    await until(() => phraseRequests === 4, "four phrasings (peloton + attack + rivals + duration)");
    await until(() => win.getBounds().width === 1060, "size restored");
    assert.ok(!win.isAlwaysOnTop());
    assert.ok(!globalShortcut.isRegistered("F19"), "remote key released after the race");
    // Every question carries the rider and the ride; the race questions say it is a race.
    assert.ok(phrased.every((m) => m.rider && m.live && m.mode === "race"), "rider and live context sent with race questions");

    // 4b. Ride: no finish line, so no target distance; the ride's own questions and a free question
    assert.ok(await button("New race"));
    await waitText("Target distance");
    assert.ok(await button("Ride"));
    await waitText("Prepare a ride");
    assert.ok(!(await evaluate('!!document.querySelector("#race-distance")')), "no target distance in a ride");
    await until(() => evaluate('!document.querySelector("main form button[type=submit]").disabled'), "ride ready");
    assert.ok(await button("Start the ride"));
    await waitText("Demo ×60");
    await until(() => win.getContentBounds().width === 352, "floating window (ride)");
    assert.ok(!(await evaluate('!!document.querySelector(".race-progress")')), "no progress bar in a ride");
    await until(() => evaluate('document.querySelector(".race-shell header .metric-value").textContent !== "—km"'), "distance ridden");
    assert.ok(await button("Keep going?"));
    await until(() => phraseRequests === 5, "ride question sent");
    assert.deepEqual([phrased[4].kind, phrased[4].mode], ["hold", "ride"]);
    assert.equal(phrased[4].live.remainingKm, undefined, "no distance to go in a ride");
    assert.ok(await button("Other"));
    await until(() => evaluate('document.activeElement?.id === "question"'), "focus on the question (ride)");
    await evaluate(`{
      const input = document.querySelector("#question");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "should I eat something now?");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }`);
    await until(() => button("Send"), "free question");
    await until(() => phraseRequests === 6, "free question sent");
    assert.deepEqual([phrased[5].kind, phrased[5].facts.question], ["free", "should I eat something now?"]);
    await checkFit("ride", true);
    assert.ok(await button("Finish"));
    await confirm("Confirm");
    await waitText("Ride review");
    await waitText("Ride, no finish line");
    await until(() => win.getBounds().width === 1060, "size restored (ride)");

    // 4c. The coach speaks first: a short race where nobody asks anything still gets an alert (at the latest the
    // 5 km to go milestone), decided without the model; the review lists it with the same rating.
    assert.ok(await button("Settings"));
    await waitText("The coach speaks first");
    await evaluate('document.querySelector("#alerts-enabled").click()');
    await until(() => evaluate('document.querySelector("#alerts-enabled").getAttribute("aria-checked") === "true"'), "alerts on");
    assert.ok(await button("Start"));
    assert.ok(await button("Race"));
    await waitText("Target distance");
    await setField("#race-distance", "6.5");
    await until(() => evaluate('!document.querySelector("main form button[type=submit]").disabled'), "short race ready");
    const phrasedBeforeAlerts = phraseRequests;
    assert.ok(await button("Start the race"));
    await waitText("Demo ×60");
    await until(() => evaluate('!!document.querySelector(".coach-stage[data-alert-rule]")'), "an alert on the coach stage", 600);
    await waitText("The coach spoke first");
    const alertRule = await evaluate('document.querySelector(".coach-stage").dataset.alertRule');
    assert.equal(phraseRequests, phrasedBeforeAlerts, "alerts never ask the model");
    assert.ok(await button("Finish"));
    await confirm("Confirm");
    await waitText("Race review");
    await until(() => evaluate(`!!document.querySelector(${JSON.stringify(`.advice-item[data-alert-rule="${alertRule}"]`)})`), "alert in the review");
    // The curves of the race, with the alert on them: its mark leads to the alert in the list.
    await until(() => evaluate('document.querySelectorAll("[data-testid=race-curves] .curve").length >= 2'), "race curves");
    await evaluate('document.querySelector(".advice-mark").click()');
    assert.ok(await evaluate('document.activeElement?.classList.contains("advice-item") && document.activeElement.hasAttribute("data-alert-rule")'), "mark opens the alert");
    // The image to share: drawn on demand, personal figures off, saved and copied as a PNG.
    assert.ok(await button("Create the image"));
    await until(() => evaluate('document.querySelector(".share-preview canvas")?.width === 2160'), "image drawn");
    assert.equal(await evaluate('document.querySelectorAll("[data-testid=share-image] [role=switch][aria-checked=true]").length'), 0, "nothing personal by default");
    assert.ok(!(await evaluate('/heart rate|kilo|weight/i.test(document.querySelector(".share-preview canvas").getAttribute("aria-label"))')));
    const imageFile = path.join(userData, "race.png");
    const { showSaveDialog } = dialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: imageFile });
    assert.ok(await button("Save the image"));
    await waitText("Image saved.");
    dialog.showSaveDialog = showSaveDialog;
    const saved = await fs.readFile(imageFile);
    assert.deepEqual([saved.readUInt32BE(16), saved.readUInt32BE(20)], [2160, 2700], "size of the saved image");
    assert.ok(await button("Copy the image"));
    await waitText("Image copied.");
    assert.ok(await clipboard.has("image/png"), "image on the clipboard");
    assert.ok(await button("Useful"));
    await waitText("1 of");
    await waitText("rated useful");
    await until(() => win.getBounds().width === 1060, "size restored (alerts)");

    // 5. History: only races ridden live (the demo and the old replay journal stay out),
    // 5-race summary, export, deletion with confirmation
    assert.ok(await button("Open history"));
    await waitText("Export");
    await waitText("Blow-ups");
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 2'), "two live races");
    await waitText("Zwift live");
    assert.ok(!(await evaluate('document.body.innerText.includes("Demo")')), "demo race not saved");

    // Open the latest race and delete it, with confirmation
    await evaluate('document.querySelector("main table tbody button").click()');
    await waitText("Delete");
    assert.ok(await button("Delete"));
    await confirm("Confirm delete");
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 1'), "race deleted");

    // 5b. The rider's data: a backup brings the deleted race back and leaves the race kept alone, a damaged file
    // changes nothing.
    const backupFile = path.join(userData, "..", `${path.basename(userData)}.borduro`);
    const showOpenDialog = dialog.showOpenDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: backupFile });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [backupFile] });
    try {
      const races = () => evaluate("window.coach.listRaces().then((list) => list.length)");
      assert.equal(await races(), 1);
      assert.ok(await button("Settings"));
      await waitText("Your data");
      assert.ok(await button("Save backup"));
      await waitText("Backup saved with 1 race and 0 imported rides");
      const kept = await evaluate("window.coach.listRaces()");
      assert.ok(await evaluate(`window.coach.deleteRace(${JSON.stringify(kept[0].date)})`));
      assert.ok(await button("Light"));
      assert.ok(await button("Choose file"));
      await waitText("Backup restored: 1 race and 0 imported rides added.");
      assert.equal(await evaluate('document.activeElement?.textContent.startsWith("Backup restored")'), true, "focus on the result");
      assert.deepEqual(await evaluate("window.coach.listRaces()"), kept);
      assert.ok(await button("Choose file"));
      await waitText("0 races and 0 imported rides added. 1 was already here.");
      await fs.writeFile(backupFile, "damaged");
      assert.ok(await button("Choose file"));
      await waitText("This file is damaged or is not a Borduro backup. Nothing was changed.");
      assert.equal(await races(), 1);
      await checkFit("settings with a backup result");
    } finally {
      Object.assign(dialog, { showSaveDialog, showOpenDialog });
      await fs.rm(backupFile, { force: true });
    }

    // 6. Responsive check (800 -> 300 px)
    for (const width of [800, 620, 390, 300]) {
      const viewSize = { width, height: 628 };
      win.webContents.enableDeviceEmulation({
        screenPosition: "desktop",
        screenSize: viewSize,
        viewSize,
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: 0,
        scale: 1,
      });
      await until(() => evaluate(`innerWidth === ${width}`), "width " + width);
      for (const page of ["Start", "Profile", "History", "Settings"]) {
        assert.ok(await button(page));
        await checkFit(`${page} ${width} px`);
      }
    }

    // 6b. Erasing the rider's data asks first, says when Strava could not be told, then leaves the work to the next
    // launch (see the "erase" phase of e2e-resume.cjs).
    const { relaunch, quit } = app;
    const { showMessageBox } = dialog;
    const { fetch } = globalThis;
    const calls = [];
    app.relaunch = () => calls.push("relaunch");
    app.quit = () => calls.push("quit");
    dialog.showMessageBox = async ({ message }) => calls.push(message.slice(0, 27));
    globalThis.fetch = async (url) => { throw new Error(`No network in this test: ${url}`); };
    try {
      const request = path.join(userData, "erase-requested");
      assert.ok(await button("Erase…"));
      await waitText("It cannot be undone.");
      assert.equal(await evaluate("document.activeElement?.textContent"), "Keep my data");
      await checkFit("erasure question 300 px");
      assert.ok(await button("Keep my data"));
      await until(() => evaluate('!document.body.innerText.includes("It cannot be undone.")'), "erasure given up");
      await assert.rejects(fs.access(request));
      assert.ok(await button("Erase…"));
      await confirm("Erase everything");
      await until(() => calls.includes("quit"), "restart to erase");
      assert.deepEqual(calls, ["Strava could not be told th", "relaunch", "quit"]);
      await fs.access(request);
      assert.equal(await evaluate("window.coach.stravaStatus().then((s) => s.connected)"), false);
    } finally {
      Object.assign(app, { relaunch, quit });
      Object.assign(dialog, { showMessageBox });
      globalThis.fetch = fetch;
    }

    // 7. Journal error and retry
    let rejectJournal = true;
    ipcMain.removeHandler("race:list");
    ipcMain.handle("race:list", async () => {
      await pause(150);
      if (rejectJournal) throw new Error("Simulated outage");
      return [];
    });
    assert.ok(await button("History"));
    await waitText("Could not open the local history");
    rejectJournal = false;
    assert.ok(await button("Retry"));
    await waitText("No races saved yet");

    console.log("Electron E2E (6 phases) passed: SVG profile/W/kg, SSE streaming, mic/Whisper, rivals, ride mode and free question, coach alerts and remote key, 5-race tracking, dark theme, backup, restore and erasure, responsive 300–1060 px.");
  } finally {
    server.close();
    localModel.close();
    await fs.rm(userData, { force: true, recursive: true }).catch(() => undefined);
  }
}

run().then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
