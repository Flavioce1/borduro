/**
 * npm run build && node_modules/.bin/electron scripts/check-pocket.cjs
 * Downloads Estelle (~121 MB) into a fresh profile and times the built app through its preload bridge.
 * First audio is the first trimmed PCM available to the player, excluding device latency. RTF uses
 * the complete generated audio, including pauses, as in the voice comparison.
 */
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { setTimeout: delay } = require("node:timers/promises");

const dir = fs.mkdtempSync(path.resolve("out/pocket-check-"));
process.env.COACH_USER_DATA = dir;
const sentence = "Oui, mais pas tout de suite. Ta réserve est à soixante pour cent : attends le sommet, puis accélère pendant trente secondes. Ensuite, reste dans les roues jusqu'à l'arrivée.";

async function measure(text) {
  const voice = "neural:pocket-estelle";
  const status = await window.coach.downloadNeuralVoice(voice);
  const model = status.models["pocket-fr"];
  if (model.model !== "ready") throw new Error(model.downloadError ?? model.model);
  const start = performance.now();
  window.coach.prepareNeuralVoice(voice);
  for (;;) {
    const { engine, engineError } = (await window.coach.neuralVoiceStatus()).engines.pocket;
    if (engine === "ready") break;
    if (engineError || engine === "unavailable") throw new Error(engineError ?? engine);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const ready = performance.now();
  let firstAudioMs, samples = 0;
  await new Promise((resolve, reject) => {
    window.coach.streamNeural({ voice, language: "fr", text }, chunk => {
      samples += chunk.length;
      for (let i = 0; firstAudioMs === undefined && i + 240 <= chunk.length; i += 240) {
        let energy = 0;
        for (let j = i; j < i + 240; j++) energy += chunk[j] ** 2;
        if (energy > 0.024) firstAudioMs = performance.now() - ready;
      }
    }, error => error ? reject(new Error(error)) : resolve());
  });
  const ms = performance.now() - ready;
  if (firstAudioMs === undefined || samples < 24000) throw new Error("Missing speech");
  return { startupMs: ready - start, firstAudioMs, ms, seconds: samples / 24000, rtf: ms * 24 / samples };
}

async function check() {
  await import(pathToFileURL(path.resolve("out/main/index.js")).href);
  while (!BrowserWindow.getAllWindows()[0]?.webContents.getURL().endsWith("index.html")) await delay(50);
  const contents = BrowserWindow.getAllWindows()[0].webContents;
  contents.setBackgroundThrottling(false);
  console.log(await contents.executeJavaScript(`(${measure})(${JSON.stringify(sentence)})`));
}

function finish(code) {
  fs.rmSync(dir, { recursive: true, force: true });
  app.exit(code);
}
setTimeout(() => finish(1), 300000);
check().then(() => finish(0), error => { console.error(error); finish(1); });
