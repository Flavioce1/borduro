// Checks the voice of the packaged Windows app as a rider's computer would run it, from a folder whose name has an accent
// and letters of another alphabet: a real question is transcribed, and both local voices load with the DLLs of the app,
// not with copies that this computer happens to have and a new PC does not.
// Used by CI after packaging: npx tsx scripts/check-windows-voice.ts dist/win-unpacked/resources <folder keeping the speech model>
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { downloadWhisperModel, findWhisperModel, transcribeWav } from "../app/main/whisper";

const [resources, modelCache] = process.argv.slice(2);
if (process.platform !== "win32" || !resources || !modelCache) throw new Error("Usage, on Windows: npx tsx scripts/check-windows-voice.ts <resources> <model folder>");

function check(ok: boolean, message: string) {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`);
  if (!ok) process.exitCode = 1;
}

async function copyFolder(from: string, to: string) {
  await fsp.mkdir(to, { recursive: true });
  for (const entry of await fsp.readdir(from, { withFileTypes: true })) {
    const [source, target] = [path.join(from, entry.name), path.join(to, entry.name)];
    await (entry.isDirectory() ? copyFolder(source, target) : fsp.copyFile(source, target));
  }
}

const work = path.join(os.tmpdir(), "borduro-check");
await fsp.rm(work, { recursive: true, force: true });
const home = path.join(work, "Éloïse d'Иван");
const app = path.join(home, "Borduro");
await copyFolder(resources, app);

// A question, spoken by the voice of Windows.
const question = path.join(home, "question.wav");
const speech = spawnSync(
  "powershell",
  [
    "-NoProfile",
    "-Command",
    `Add-Type -AssemblyName System.Speech
$voice = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voice.SetOutputToWaveFile($env:QUESTION, (New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo 16000, Sixteen, Mono))
$voice.Speak("How many kilometers before the finish?")
$voice.Dispose()`,
  ],
  { encoding: "utf8", env: { ...process.env, QUESTION: question } },
);
if (speech.status !== 0 || !fs.existsSync(question)) throw new Error(`No question to transcribe: ${speech.stderr}`);

let model = findWhisperModel({ userDataDir: modelCache });
if (!model) {
  const { modelPath, error } = await downloadWhisperModel(modelCache);
  if (!modelPath) throw new Error(`The speech model could not be downloaded: ${error}`);
  model = modelPath;
}
await copyFolder(path.dirname(model), path.join(home, "models"));

// The recording goes to the temporary folder, which is in the rider's own folder too.
process.env.TEMP = process.env.TMP = home;
const heard = await transcribeWav(fs.readFileSync(question), { userDataDir: home, bundledDir: path.join(app, "whisper"), language: "en" });
check(/kilomet(er|re)s before the finish/i.test(heard.text ?? ""), `whisper-cli heard "${heard.text ?? heard.error}" in ${heard.ms} ms`);

// Each voice in its own process, as in the app: Windows gives a process a single onnxruntime.dll, and they need two versions.
for (const [voice, module, needs] of [
  ["Supertonic", "sherpa-onnx.node", ["onnxruntime.dll"]],
  ["Pocket", "pocket", ["onnxruntime.dll", "msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll"]],
] as const) {
  const list = "require(process.argv[1]); console.log(JSON.stringify(process.report.getReport().sharedObjects))";
  const { status, stdout, stderr } = spawnSync(process.execPath, ["-e", list, path.join(app, "tts-runtime", module)], { encoding: "utf8" });
  check(status === 0, `the ${voice} voice loads ${stderr.trim()}`);
  const loaded: string[] = status === 0 ? JSON.parse(stdout) : [];
  for (const name of needs) {
    const file = loaded.find((dll) => path.basename(dll).toLowerCase() === name);
    check(Boolean(file?.toLowerCase().includes("\\borduro-check\\")), `${voice}: ${file ?? `${name} is not loaded`}`);
  }
}
