// Takes the README screenshots from the built app, with a made-up rider (see demo-data.cjs). Run through run.mjs:
//   npm run screenshots
// One Electron process per set, because each set starts the app with its own settings:
//   SHOT_SET=start   docs/images/prepare.jpg       start screen, light theme, with the course from earlier rides
//   SHOT_SET=setup   docs/images/setup.jpg         first-time setup, the "During the race" step
//   SHOT_SET=dark    docs/images/profile-dark.jpg  power profile, dark theme
//                    docs/images/review-dark.jpg   the curves of a race with the advice on them, dark theme
//   SHOT_SET=share   docs/images/share-image.jpg   the image of that race to share (SHOT_THEME, SHOT_LANG)
//   SHOT_SET=plan    docs/images/pace-plan.jpg     the pace plan of the start screen (SHOT_THEME, SHOT_LANG)
//   SHOT_SET=demo    docs/images/demo*.jpg        the demo: start screen, opening, on the climb, review (SHOT_LANG)
//   SHOT_SET=film    docs/images/demo.gif          the first five minutes of the demo, sped up (needs ffmpeg)
//   SHOT_SET=relief  docs/images/race-relief.jpg   the race window on a route ridden before: the relief strip
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { app, BrowserWindow, nativeImage } = require("electron");
const { reviewCurves, reviewRoad, writeDemoData, writeLiveRide } = require("./demo-data.cjs");

const SET = process.env.SHOT_SET;
const OUT = path.resolve(process.env.SHOTS_DIR || path.join("docs", "images"));
/** The README images are 1600 px wide (the 1060 px window on a 2x screen, scaled down); the race window stays as is. */
const MAX_WIDTH = 1600;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** The demo film: this many frames over these seconds of race, asking "Attack?" before the climb and after it. */
const FILM = { frames: 150, seconds: 300, fps: 12, width: 640, holdS: 2.2, asks: [30, 268] };

/** Fake coach server: the race window's sentence is built only from the facts the app sent. */
let lastReply = "";
let screenKm = 0;
const spokenDuration = (seconds) => {
  const m = Math.floor(seconds / 60);
  const r = Math.round(seconds % 60);
  if (m === 0) return `${r} seconds`;
  return r === 0 ? `${m} minute${m > 1 ? "s" : ""}` : `${m} minute${m > 1 ? "s" : ""} ${r}`;
};
function replyFromFacts(body) {
  const f = (body && body.facts) || {};
  const state = `You have ${f.balancePercent} percent of your reserve and ${Math.round(screenKm)} kilometers to go.`;
  if (f.verdict === "go") return `Yes, go: ${f.targetPower} watts holds to the finish. ${state}`;
  if (f.verdict === "partial") return `Short attack only: ${f.targetPower} watts for ${spokenDuration(f.attackSeconds)} at most. ${state}`;
  return `Not now: stay under ${f.maxPowerToFinish} watts to the finish. ${state}`;
}
const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  if (req.method === "POST") {
    lastReply = replyFromFacts(JSON.parse(raw));
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
    res.write(`event: done\ndata: ${JSON.stringify({ text: lastReply, modelMs: 600 })}\n\n`);
    return res.end();
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ ok: true, plan: "pro", status: "active", perHour: 120, remainingThisHour: 118 }));
});

/** Three races of the made-up rider; the newest one has rated answers and alerts for the review shot. */
function journal(newestRide) {
  const daysBefore = (days, h, m) => new Date(newestRide.getFullYear(), newestRide.getMonth(), newestRide.getDate() - days, h, m).toISOString();
  return [
    {
      date: newestRide.toISOString(), raceDistanceM: 31600, ...reviewCurves(), road: reviewRoad(), bonked: false,
      exchanges: [
        { atS: 2310, question: "can I attack?", verdict: "no", quickText: "No. Reserve at 19%, 6 km to go: hold 240 W and wait for the last kilometer.", text: "Not now. You are at 19 percent with six kilometers left: hold 240 watts and keep it for the last kilometer.", ms: 1420, useful: true },
        { atS: 1502, question: "stay here or bridge?", verdict: "partial", quickText: "Partly. The gap is 8 s: 40 s at 330 W closes it, then recover in the wheel.", text: "You can bridge, but keep it short: forty seconds at 330 watts, then sit on the wheel.", ms: 1180, useful: true },
        { atS: 640, question: "can I attack?", verdict: "go", quickText: "Yes. Reserve at 89%: 2 min at 300 W costs 32% and leaves you 57%.", text: "Go. You have 89 percent in the tank: two minutes at 300 watts and you still keep 57.", ms: 960, useful: false },
      ],
      // Watts as the alert rules compute them: CP 247 W + the reserve left over the time to the finish.
      alerts: [
        { atS: 2390, rule: "to-go-5km", text: "5 km to go: you can hold 258 W to the line.", useful: true },
        { atS: 1527, rule: "reserve-below-50", text: "Reserve under 50%. Stay under 254 W to the finish.", useful: true },
        { atS: 905, rule: "hr-lost", text: "Heart rate signal lost." },
      ],
    },
    {
      date: daysBefore(7, 9, 30), raceDistanceM: 42000, summary: { durationS: 4012, avgPower: 221, minBalancePercent: 9, gapS: 0 }, bonked: true,
      exchanges: [{ atS: 3300, question: "can I attack?", verdict: "no", quickText: "No. Reserve at 12%.", ms: 2100, useful: true }],
    },
    { date: daysBefore(14, 18, 45), raceDistanceM: 23500, summary: { durationS: 2105, avgPower: 248, minBalancePercent: 34, gapS: 0 }, exchanges: [] },
  ];
}

async function until(test, what) {
  for (let i = 0; i < 600; i++) {
    if (await test()) return;
    await pause(50);
  }
  throw new Error(`timeout: ${what}`);
}

async function run() {
  const sets = ["start", "setup", "dark", "share", "relief", "plan", "demo", "film"];
  if (!sets.includes(SET)) throw new Error(`SHOT_SET must be one of ${sets.join(", ")}`);
  const work = await fs.mkdtemp(path.join(os.tmpdir(), "borduro-shots-"));
  const userData = path.join(work, "userData");
  await fs.mkdir(path.join(userData, "courses"), { recursive: true });
  const { activitiesDir, newestRide } = writeDemoData(path.join(work, "Zwift"), { training: SET === "dark" });
  process.env.COACH_USER_DATA = userData;
  let writeRide = () => {};
  if (SET === "relief") {
    writeRide = writeLiveRide(path.join(work, "Zwift"), Number(process.env.SHOT_RIDE_M || 6200));
  } else {
    // The demo replays the newest ride: it enables the start button, and drives the race window.
    process.env.COACH_DEMO_RIDE = "latest";
    process.env.COACH_DEMO_SPEED = "5";
  }
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  await fs.writeFile(path.join(userData, "settings.json"), JSON.stringify({
    setupDone: SET !== "setup", theme: SET === "dark" ? "dark" : process.env.SHOT_THEME || "light", language: process.env.SHOT_LANG || "en",
    // Nothing listens there for the film: a visitor who has just installed Borduro has no coach AI either.
    activitiesDir, serverUrl: `http://127.0.0.1:${SET === "film" ? 9 : server.address().port}`, token: "shots",
    voiceEnabled: false, sfxEnabled: false, weightKg: 72, recentKm: [31.6, 42, 23.5],
  }));
  if (SET === "dark" || SET === "share") {
    for (const [i, race] of journal(newestRide).entries()) {
      await fs.writeFile(path.join(userData, "courses", `r${i}.json`), JSON.stringify({ source: "sensors", ...race }));
    }
  }

  await import(pathToFileURL(path.resolve("out/main/index.js")).href);
  await until(() => BrowserWindow.getAllWindows()[0]?.webContents.getURL().endsWith("index.html"), "window");
  const win = BrowserWindow.getAllWindows()[0];
  win.webContents.setBackgroundThrottling(false);
  // macOS hides its scroll bars by itself; Linux and Windows would draw one in the shots.
  await win.webContents.insertCSS("html { scrollbar-width: none !important; }");
  const ev = (script) => win.webContents.executeJavaScript(script, true);
  const click = (label) => ev(`(() => { const b = [...document.querySelectorAll("button")].find((i) => i.offsetWidth && (i.textContent.trim().startsWith(${JSON.stringify(label)}) || (i.getAttribute("aria-label") || "").startsWith(${JSON.stringify(label)}))); if (!b || b.disabled) return false; b.click(); return true; })()`);
  const save = async (name, image) => {
    const out = image.getSize().width > MAX_WIDTH ? image.resize({ width: MAX_WIDTH, quality: "best" }) : image;
    await fs.writeFile(path.join(OUT, `${name}.jpg`), out.toJPEG(85));
    console.log(`${name}.jpg`, JSON.stringify(out.getSize()));
  };
  const shot = async (name, waitMs) => {
    // Park the mouse away from the buttons, so that no hover state shows.
    win.webContents.sendInputEvent({ type: "mouseMove", x: 3, y: 300 });
    await pause(waitMs);
    // Without a graphics card, what is drawn runs late on the page: wait until two pictures in a row are the same.
    let image = await win.webContents.capturePage();
    for (let i = 0; i < 20; i++) {
      const before = image.toBitmap();
      await pause(500);
      image = await win.webContents.capturePage();
      if (image.toBitmap().equals(before)) break;
    }
    await save(name, image);
  };
  win.setContentSize(1060, 790);

  if (SET === "setup") {
    await until(() => ev('/First-time setup/.test(document.body.innerText)'), "setup");
    // One step at a time: a step that saves what it holds disables the button until it is done.
    for (let step = 2; step <= 8; step++) {
      await until(() => click("Continue"), `continue to step ${step}`);
      await until(() => ev(`/Step ${step} of/.test(document.body.innerText)`), `step ${step}`);
    }
    await shot("setup", 2600);
    return;
  }

  if (SET === "plan") {
    await until(() => ev('!!document.querySelector("[data-testid=pace-plan] .plan-chart")'), "pace plan");
    await ev('window.scrollTo(0, document.querySelector("[data-testid=pace-plan]").getBoundingClientRect().top + window.scrollY - 84)');
    await pause(2000);
    const box = await ev('(() => { const b = document.querySelector("[data-testid=pace-plan]").getBoundingClientRect(); return { x: Math.floor(b.x) - 16, y: Math.floor(b.y) - 12, width: Math.ceil(b.width) + 32, height: Math.ceil(b.height) + 24 }; })()');
    await save("pace-plan", await win.webContents.capturePage(box));
    return;
  }

  await until(() => ev('/Critical power|Puissance critique/.test(document.body.innerText)'), "profile");
  if (SET === "start") {
    await until(() => ev('!!document.querySelector("[data-testid=course-brief]") && !document.querySelector("main form button[type=submit]").disabled'), "course and demo");
    await shot("prepare", 2800);
    return;
  }

  if (SET === "dark") {
    await click("Profile");
    await shot("profile-dark", 1800);
    await click("History");
    await until(() => ev('!!document.querySelector("main table tbody button")'), "history rows");
    await ev('document.querySelector("main table tbody button").click()');
    await until(() => ev('/Back to history/.test(document.body.innerText)'), "race review");
    // The curves of the race with the advice on them, their heading just under the app bar.
    await ev('(() => { const h = [...document.querySelectorAll("main h2, main h3")].find((e) => /Race curves/.test(e.textContent)); window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - 84); })()');
    await shot("review-dark", 1200);
    return;
  }

  if (SET === "demo") {
    // The README keeps the climb only; the rest is written when looking at the screens in another folder.
    const look = async (name, waitMs) => (process.env.SHOTS_DIR ? shot(name, waitMs) : pause(waitMs));
    await look("demo-start", 2000);
    await until(() => ev('(() => { const b = [...document.querySelectorAll("main header button")][0]; b?.click(); return !!b; })()'), "demo button");
    await until(() => ev('!!document.querySelector(".race-shell")'), "race window");
    await look("demo-open", 2500);
    // On the climb, the reserve going down.
    await pause(Number(process.env.SHOT_DEMO_S || 215) * 1000);
    await shot("demo", 0);
    await click(process.env.SHOT_LANG === "fr" ? "Terminer" : "Finish");
    await pause(900);
    await click(process.env.SHOT_LANG === "fr" ? "Confirmer" : "Confirm");
    await look("demo-review", 2500);
    return;
  }

  if (SET === "film") {
    // The demo as a visitor finds it: no AI is set up, so every answer is the one the code computes.
    const { frames, seconds, holdS, asks } = FILM;
    await until(() => ev('(() => { const b = [...document.querySelectorAll("main header button")][0]; b?.click(); return !!b; })()'), "demo button");
    await until(() => ev('!!document.querySelector(".race-shell")'), "race window");
    win.webContents.sendInputEvent({ type: "mouseMove", x: 3, y: 300 });
    const dir = path.join(work, "film");
    await fs.mkdir(dir);
    const list = [];
    const start = Date.now();
    const left = [...asks];
    for (let i = 0; i < frames; i++) {
      const atS = (i * seconds) / frames;
      await pause(start + atS * 1000 - Date.now());
      const asked = left.length > 0 && atS >= left[0];
      if (asked) {
        left.shift();
        await click("Attack?");
        await pause(700);
      }
      const file = path.join(dir, `${String(i).padStart(4, "0")}.png`);
      const image = await win.webContents.capturePage();
      await fs.writeFile(file, image.resize({ width: FILM.width, quality: "best" }).toPNG());
      list.push(`file '${file}'`, `duration ${asked ? holdS : 1 / FILM.fps}`);
    }
    list.push(list.at(-2));
    await fs.writeFile(path.join(dir, "list.txt"), list.join("\n"));
    const filter = "split[a][b];[a]palettegen=max_colors=96:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle";
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vsync", "vfr", "-filter_complex", filter, path.join(OUT, "demo.gif")]);
    console.log("demo.gif");
    return;
  }

  if (SET === "share") {
    await click(process.env.SHOT_LANG === "fr" ? "Journal" : "History");
    await until(() => ev('!!document.querySelector("main table tbody button")'), "history rows");
    await ev('document.querySelector("main table tbody button").click()');
    await until(() => ev('!!document.querySelector("[data-testid=share-image] button")'), "race review");
    await ev('document.querySelector("[data-testid=share-image] button").click()');
    await until(() => ev('document.querySelector(".share-preview canvas")?.width === 2160'), "image drawn");
    // The three personal figures stay hidden, as they are for a rider who touches nothing.
    const png = await ev('document.querySelector(".share-preview canvas").toDataURL("image/png")');
    await save("share-image", nativeImage.createFromDataURL(png).resize({ width: 1080, quality: "best" }));
    return;
  }

  if (SET === "relief") {
    await until(() => click("Join"), "ride under way");
    await until(() => ev('!!document.querySelector(".relief")'), "relief strip");
    // The game writes its file every 40 s; written every second here, it stands in for a power meter.
    const writing = setInterval(writeRide, 1000);
    await pause(35_000);
    screenKm = await ev('Number(document.querySelector(".race-shell").innerText.match(/Remaining\\s*([\\d.]+)\\s*km/)[1])');
    await click("Attack?");
    await until(() => lastReply !== "", "reply");
    await shot("race-relief", 2500);
    clearInterval(writing);
    return;
  }

  // start, setup, dark... each set returns once its image is saved.
  throw new Error(`nothing was taken for ${SET}`);
}

run().then(
  () => {
    server.close();
    app.exit(0);
  },
  (error) => {
    console.error(error);
    server.close();
    app.exit(1);
  },
);
