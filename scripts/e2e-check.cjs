const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, ipcMain } = require("electron");

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = "2026-01-03T16:39:44.000Z";
let phraseRequests = 0;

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

async function until(test, context) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await test()) return;
    await pause(50);
  }
  throw new Error("Expected state not reached: " + context);
}

async function run() {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "coach-e2e-"));
  try {
    process.env.COACH_USER_DATA = userData;
    await fs.mkdir(path.join(userData, "courses"), { recursive: true });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await fs.writeFile(path.join(userData, "settings.json"), JSON.stringify({
      setupDone: false,
      language: "en",
      activitiesDir: path.join(os.homedir(), "Documents", "Zwift", "Activities"),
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
    await fs.writeFile(path.join(userData, "courses", "damaged.json"), "{");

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
    assert.ok(await button("Continue"));
    await waitText("Step 2 of 9");
    await until(() => evaluate('/[0-9]+ FIT rides?/.test(document.querySelector("main [role=status]")?.textContent ?? "")'), "FIT folder");
    for (let step = 3; step <= 9; step++) {
      assert.ok(await button("Continue"), `continue to step ${step}`);
      await waitText(`Step ${step} of 9`);
      if (step === 6) {
        assert.ok(await button("Test server"));
        await until(() => evaluate('!document.body.innerText.includes("Testing the server")'), "server test");
      }
    }
    await waitText("Server reachable");
    await checkFit("setup summary");
    assert.ok(await button("Build my profile"));
    await waitText("Critical power");
    await checkFit("start", true);

    // 2. Profile + SVG power curve
    assert.ok(await button("View profile"));
    await waitText("Best efforts");
    assert.ok(await evaluate('!!document.querySelector("main svg[role=img]")'), "SVG power curve");
    await checkFit("profile");

    // 3. Settings: System/Light/Dark theme + weight + voice + Whisper + rivals + Strava + server test
    assert.ok(await button("Settings"));
    await waitText("Appearance and racing");
    await waitText("Voice input");
    await waitText("Live rivals");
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

    // Check W/kg in the profile
    assert.ok(await button("Profile"));
    await waitText("W/kg");

    // 4. FIT replay + dark mode + pause + question with a duration + Finish confirmation
    assert.ok(await button("Start"));
    await evaluate('document.querySelector("[data-slot=tabs-trigger]").focus()');
    await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))`);
    await until(() => evaluate('document.activeElement?.textContent.includes("FIT replay")'), "keyboard navigation in the mode picker");
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Return" });
    await until(() => evaluate('document.activeElement?.getAttribute("aria-selected") === "true"'), "keyboard activation of replay");
    await until(() => evaluate('document.querySelector("#replay-ride")?.options.length > 1'), "rides for replay");
    await evaluate(`{
      const picker = document.querySelector("#replay-ride");
      picker.selectedIndex = 1;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    }`);
    await until(() => evaluate('!document.querySelector("main form button[type=submit]").disabled'), "replay ready");
    assert.ok(await button("×60"));
    assert.ok(await button("Start the replay"));
    await waitText("Replay ×60");
    await until(() => win.getBounds().width === 352, "floating window");
    assert.ok(win.isAlwaysOnTop());
    await until(() => evaluate('document.querySelector(".race-shell header .metric-value").textContent !== "—km"'), "remaining distance");

    // Dark theme toggle, Peloton + My data panel, and pause
    assert.ok(await button("Switch to dark theme"));
    await until(() => evaluate('document.querySelector("[data-theme=dark]") !== null'), "dark theme active");
    assert.ok(await button("Show the Nearby riders"));
    await waitText("My data");
    await waitText("Nearby riders");
    await waitText("Lucas Moreau");
    assert.ok(await button("Analyze peloton"));
    await until(() => phraseRequests === 1, "peloton analysis sent");
    assert.ok(await button("Hide the Nearby riders"));
    await until(() => win.getBounds().width === 352, "window collapsed");

    assert.ok(await button("Pause replay"));
    await waitText("pause");
    assert.ok(await button("Resume replay"));

    // Attack question + free question with a duration + rivals (Phase 4) + mic button (Phase 2)
    assert.ok(await evaluate('!!document.querySelector("button[aria-label*=voice]")'), "mic button present");
    assert.ok(await button("Attack?"));
    await waitText("Simulated reply");
    assert.ok(await evaluate('["go", "partial", "no"].includes(document.querySelector(".coach-stage").dataset.verdict)'));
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
    await waitText("Confirm");
    assert.ok(await button("Confirm"));
    await waitText("Race review");
    await waitText("Did the coach make you blow up?");
    assert.ok(await button("No"));
    assert.ok(await button("Useful"));
    await waitText("rated useful");
    await until(() => phraseRequests === 4, "four phrasings (peloton + attack + rivals + duration)");
    await until(() => win.getBounds().width === 1060, "size restored");
    assert.ok(!win.isAlwaysOnTop());

    // 5. Journal: 5-race summary, export, Live / Replay filter, deletion with confirmation
    assert.ok(await button("Open history"));
    await waitText("Export");
    await waitText("Blow-ups");
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 2'), "two races");
    await waitText("Zwift live");
    await waitText("FIT replay");
    assert.ok(await button("FIT replay"));
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 1'), "replay filter");
    assert.ok(await button("All"));
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 2'), "all races");

    // Open the replayed race and delete it, with confirmation
    await evaluate('document.querySelector("main table tbody button").click()');
    await waitText("Delete");
    assert.ok(await button("Delete"));
    await waitText("Confirm delete");
    assert.ok(await button("Confirm delete"));
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 1'), "race deleted");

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

    console.log("Electron E2E (6 phases) passed: SVG profile/W/kg, SSE streaming, mic/Whisper, rivals, 5-race tracking, dark theme, responsive 300–1060 px.");
  } finally {
    server.close();
    await fs.rm(userData, { force: true, recursive: true }).catch(() => undefined);
  }
}

run().then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
