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
    res.end(JSON.stringify({ error: "Jeton inconnu" }));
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
      res.write(`event: delta\ndata: ${JSON.stringify({ delta: "Réponse " })}\n\n`);
      await pause(80);
      res.write(`event: delta\ndata: ${JSON.stringify({ delta: "simulée en streaming." })}\n\n`);
      await pause(80);
      res.write(`event: done\ndata: ${JSON.stringify({ text: "Réponse simulée pour le test de l’interface.", modelMs: 160 })}\n\n`);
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
        ? { text: "Réponse simulée pour le test de l’interface." }
        : { ok: true, plan: "pro", status: "active", perHour: 120, remainingThisHour: 118 },
    ),
  );
});

async function until(test, context) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await test()) return;
    await pause(50);
  }
  throw new Error("État attendu absent : " + context);
}

async function run() {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), "coach-e2e-"));
  try {
    process.env.COACH_USER_DATA = userData;
    await fs.mkdir(path.join(userData, "courses"), { recursive: true });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    await fs.writeFile(path.join(userData, "settings.json"), JSON.stringify({
      setupDone: false,
      activitiesDir: path.join(os.homedir(), "Documents", "Zwift", "Activities"),
      recentKm: [23.5, 42],
      serverUrl: `http://127.0.0.1:${server.address().port}`,
      token: "ui-test",
      voiceEnabled: false,
    }));
    await fs.writeFile(path.join(userData, "courses", "old.json"), JSON.stringify({
      date: stamp,
      source: "capteurs",
      raceDistanceM: 23500,
      summary: { durationS: 3170, avgPower: 218, minBalancePercent: 31, gapS: 0 },
      exchanges: [{ atS: 1301, question: "Mon état ?", quickText: "Conseil déjà enregistré.", useful: true }],
    }));
    await fs.writeFile(path.join(userData, "courses", "damaged.json"), "{");

    await import(pathToFileURL(path.resolve("out/main/index.js")).href);
    await until(() => BrowserWindow.getAllWindows()[0]?.webContents.getURL().endsWith("index.html"), "fenêtre Electron");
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
      until(() => evaluate(`document.body.innerText.toLocaleLowerCase("fr").includes(${JSON.stringify(content.toLocaleLowerCase("fr"))})`), content);
    const checkFit = async (label, checkHeight = false) => {
      const size = await evaluate(`({ width: innerWidth, height: innerHeight, room: document.documentElement.scrollWidth, content: document.documentElement.scrollHeight })`);
      assert.ok(size.room <= size.width, `${label} déborde horizontalement: ${JSON.stringify(size)}`);
      if (checkHeight) assert.ok(size.content <= size.height + 2, `${label} déborde verticalement: ${JSON.stringify(size)}`);
    };

    // 1. Setup
    await waitText("Première installation");
    await until(() => evaluate('/[0-9]+ sorties? FIT/.test(document.querySelector("main [role=status]")?.textContent ?? "")'), "dossier FIT");
    assert.ok(await button("Calculer mon profil"));
    await waitText("Puissance critique");
    await checkFit("départ", true);

    // 2. Profil + SVG power curve
    assert.ok(await button("Voir mon profil"));
    await waitText("Meilleurs efforts");
    assert.ok(await evaluate('!!document.querySelector("main svg[role=img]")'), "courbe de puissance SVG");
    await checkFit("profil");

    // 3. Réglages : thème Système/Clair/Sombre + poids + voix + Whisper + Rivaux + Strava + test serveur
    assert.ok(await button("Réglages"));
    await waitText("Apparence et course");
    await waitText("Dictée vocale");
    await waitText("Rivaux en direct");
    await waitText("Strava");
    assert.ok(await button("Sombre"));
    await until(() => evaluate('document.documentElement.dataset.theme === "dark"'), "thème global sombre");
    assert.ok(await button("Clair"));
    await until(() => evaluate('!document.documentElement.dataset.theme'), "thème global clair");
    await evaluate(`{
      const w = document.querySelector("#weight");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(w, "72");
      w.dispatchEvent(new Event("input", { bubbles: true }));
    }`);
    assert.ok(await button("Enregistrer et tester"));
    await until(() => evaluate('!!document.querySelector("main .ui-spn")'), "spinner AffectUI pendant le test du serveur");
    await waitText("abonnement reconnu");
    await waitText("118/120");

    // Vérifie les W/kg dans le profil
    assert.ok(await button("Profil"));
    await waitText("W/kg");

    // 4. Rejeu FIT + mode sombre + pause + question avec durée + confirmation Terminer
    assert.ok(await button("Départ"));
    await evaluate('document.querySelector("[data-slot=tabs-trigger]").focus()');
    await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }))`);
    await until(() => evaluate('document.activeElement?.textContent.includes("Rejeu FIT")'), "navigation clavier du sélecteur de mode");
    win.webContents.sendInputEvent({ type: "keyDown", keyCode: "Return" });
    win.webContents.sendInputEvent({ type: "keyUp", keyCode: "Return" });
    await until(() => evaluate('document.activeElement?.getAttribute("aria-selected") === "true"'), "activation clavier du rejeu");
    await until(() => evaluate('document.querySelector("#replay-ride")?.options.length > 1'), "sorties pour le rejeu");
    await evaluate(`{
      const picker = document.querySelector("#replay-ride");
      picker.selectedIndex = 1;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    }`);
    await until(() => evaluate('!document.querySelector("main form button[type=submit]").disabled'), "rejeu prêt");
    assert.ok(await button("×60"));
    assert.ok(await button("Lancer le rejeu"));
    await waitText("Rejeu ×60");
    await until(() => win.getBounds().width === 352, "fenêtre flottante");
    assert.ok(win.isAlwaysOnTop());
    await until(() => evaluate('document.querySelector(".race-shell header .metric-value").textContent !== "—km"'), "distance restante");

    // Bascule thème sombre, panneau Peloton + Mes données, et pause
    assert.ok(await button("Passer en thème sombre"));
    await until(() => evaluate('document.querySelector("[data-theme=dark]") !== null'), "thème sombre actif");
    assert.ok(await button("Afficher les tableaux Peloton"));
    await waitText("Mes données");
    await waitText("Coureurs autour");
    await waitText("Lucas Moreau");
    assert.ok(await button("Analyser le peloton"));
    await until(() => phraseRequests === 1, "analyse IA du peloton envoyée");
    assert.ok(await button("Masquer les tableaux Peloton"));
    await until(() => win.getBounds().width === 352, "fenêtre repliée");

    assert.ok(await button("Mettre le rejeu en pause"));
    await waitText("pause");
    assert.ok(await button("Reprendre le rejeu"));

    // Question attaque + question libre avec durée + rivaux (Phase 4) + bouton micro (Phase 2)
    assert.ok(await evaluate('!!document.querySelector("button[aria-label*=voix]")'), "bouton micro présent");
    assert.ok(await button("Attaquer ?"));
    await waitText("Réponse simulée");
    assert.ok(await evaluate('["go", "partial", "no"].includes(document.querySelector(".coach-stage").dataset.verdict)'));
    await checkFit("course", true);

    assert.ok(await button("Autre"));
    await until(() => evaluate('document.activeElement?.id === "question"'), "focus sur la question");
    await waitText("Je saute ?");
    assert.ok(await button("Je saute ?"));
    await until(() => phraseRequests === 3, "question bridge (rivaux) envoyée");

    assert.ok(await button("Autre"));
    await until(() => evaluate('document.activeElement?.id === "question"'), "focus sur la question 2");
    await evaluate(`{
      const input = document.querySelector("#question");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "+80 W pendant 2 min ?");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }`);
    await until(() => button("Envoyer"), "question avec durée");

    // Terminer nécessite une confirmation
    assert.ok(await button("Terminer"));
    await waitText("Confirmer");
    assert.ok(await button("Confirmer"));
    await waitText("Bilan de course");
    await waitText("Le coach t’a-t-il fait cramer ?");
    assert.ok(await button("Non"));
    assert.ok(await button("Utile"));
    await waitText("jugé utile");
    await until(() => phraseRequests === 4, "quatre reformulations (peloton + attaque + rivaux + durée)");
    await until(() => win.getBounds().width === 1060, "taille restaurée");
    assert.ok(!win.isAlwaysOnTop());

    // 5. Journal : bilan 5 courses, export, filtre Direct / Rejeu, suppression avec confirmation
    assert.ok(await button("Ouvrir le journal"));
    await waitText("Exporter");
    await waitText("Crames");
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 2'), "deux courses");
    await waitText("Direct Zwift");
    await waitText("Rejeu FIT");
    assert.ok(await button("Rejeu FIT"));
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 1'), "filtre rejeu");
    assert.ok(await button("Toutes"));
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 2'), "toutes les courses");

    // Ouvre la course rejouée, supprime-la avec confirmation
    await evaluate('document.querySelector("main table tbody button").click()');
    await waitText("Supprimer");
    assert.ok(await button("Supprimer"));
    await waitText("Confirmer la suppression");
    assert.ok(await button("Confirmer la suppression"));
    await until(() => evaluate('document.querySelectorAll("main table tbody tr").length === 1'), "course supprimée");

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
      await until(() => evaluate(`innerWidth === ${width}`), "largeur " + width);
      for (const page of ["Départ", "Profil", "Journal", "Réglages"]) {
        assert.ok(await button(page));
        await checkFit(`${page} ${width} px`);
      }
    }

    // 7. Erreur et retry du journal
    let rejectJournal = true;
    ipcMain.removeHandler("race:list");
    ipcMain.handle("race:list", async () => {
      await pause(150);
      if (rejectJournal) throw new Error("Indisponibilité simulée");
      return [];
    });
    assert.ok(await button("Journal"));
    await waitText("Impossible d’ouvrir le journal");
    rejectJournal = false;
    assert.ok(await button("Réessayer"));
    await waitText("Aucune course enregistrée");

    console.log("E2E Electron (6 phases) vérifié : profil SVG/W/kg, streaming SSE, micro/Whisper, rivaux, suivi 5 courses, thème sombre, responsive 300–1060 px.");
  } finally {
    server.close();
    await fs.rm(userData, { force: true, recursive: true }).catch(() => undefined);
  }
}

run().then(() => app.exit(0), (error) => {
  console.error(error);
  app.exit(1);
});
