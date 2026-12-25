/** The Electron side of capture.ts: one window that records a list of clips with the app's VoiceRecorder. */
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const [list, mic, page] = process.argv.slice(-3);
// "%noloop": the clip is played once, then silence.
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-file-for-fake-audio-capture", `${mic}%noloop`);
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.setPath("userData", `${mic}.profile`);
app.disableHardwareAcceleration();

/** Runs in the page: records for `ms` and returns every sample received, before the recorder encodes them. */
const RECORD = `async (ms) => {
  window.NativeAudioContext ??= window.AudioContext;
  // Without a sound card Chromium falls back to 44.1 kHz; a Mac's own microphone and speakers run at 48 kHz.
  window.AudioContext = class extends window.NativeAudioContext { constructor() { super({ sampleRate: 48000 }); } };
  const recorder = new Recorder.VoiceRecorder();
  await recorder.start();
  await new Promise((resolve) => setTimeout(resolve, ms));
  const chunks = recorder.chunks;
  await recorder.stop();
  return chunks;
}`;

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await window.loadFile(page);
  const jobs = JSON.parse(fs.readFileSync(list, "utf8"));
  // The first recording of a session opens the audio service and loses more of the start: spend it here.
  fs.copyFileSync(jobs[0]?.mic, mic);
  await window.webContents.executeJavaScript(`(${RECORD})(500)`);
  for (const [i, job] of jobs.entries()) {
    fs.copyFileSync(job.mic, mic);
    const ms = Math.ceil(((fs.statSync(job.mic).size - 44) / 2 / 48000) * 1000) + 150;
    const chunks = await window.webContents.executeJavaScript(`(${RECORD})(${ms})`);
    fs.writeFileSync(job.out, Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
    if ((i + 1) % 25 === 0) console.log(`${path.basename(mic, ".wav")}: ${i + 1}/${jobs.length}`);
  }
  app.exit(0);
}).catch((error) => {
  console.log(error);
  app.exit(1);
});
