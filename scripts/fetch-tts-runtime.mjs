import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

/**
 * Puts the Sherpa and Pocket runtimes for each target in
 * build/tts-runtime/<platform>-<arch>/, where electron-builder picks it up (extraResources in
 * electron-builder.yml). npm only installs the package of the machine it runs on, and a Mac release also
 * builds for the other architecture, so each package is fetched from the npm registry here, at the exact
 * version and integrity recorded in package-lock.json.
 *
 *   node scripts/fetch-tts-runtime.mjs                       the machine's own target
 *   node scripts/fetch-tts-runtime.mjs darwin-arm64 darwin-x64
 *
 * The voice model itself is never bundled: the app downloads it on first use (app/main/voiceModel.ts).
 */

const root = path.resolve(import.meta.dirname, "..");

/** The regular files of a .tgz, by path (npm tarballs are plain ustar: no tar binary needed, on any system). */
function untar(tgz) {
  const tar = gunzipSync(tgz);
  const files = new Map();
  const field = (block, start, length) => block.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = [field(header, 345, 155), field(header, 0, 100)].filter(Boolean).join("/");
    const size = parseInt(field(header, 124, 12).trim() || "0", 8);
    const type = String.fromCharCode(header[156] || 48);
    if (type === "0") files.set(name, tar.subarray(offset + 512, offset + 512 + size));
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));

const ownTarget = `${process.platform === "win32" ? "win" : process.platform}-${process.arch}`;
const targets = process.argv.slice(2).length ? process.argv.slice(2) : [ownTarget];

/** A server refuses or drops a download now and then, above all when several builds ask at once. */
const RETRY_WAITS_S = [2, 5, 15, 30];

/** The file at this address, only if it is the expected one. */
async function download(url, algorithm, expected, encoding) {
  for (let attempt = 0; ; attempt++) {
    let problem;
    try {
      const res = await fetch(url);
      const data = Buffer.from(await res.arrayBuffer());
      if (!res.ok) problem = `HTTP ${res.status}`;
      else if (createHash(algorithm).update(data).digest(encoding) !== expected) problem = "integrity mismatch, refusing the download";
      else return data;
    } catch (error) {
      problem = error.cause?.message ?? error.message;
    }
    const waitS = RETRY_WAITS_S[attempt];
    if (waitS === undefined) throw new Error(`${url}: ${problem}`);
    console.warn(`${url}: ${problem}. Trying again in ${waitS} s.`);
    await new Promise((resolve) => setTimeout(resolve, waitS * 1000));
  }
}

async function unpack(name) {
  const entry = lock.packages[`node_modules/${name}`];
  const [algorithm, expected] = entry.integrity.split("-", 2);
  return untar(await download(entry.resolved, algorithm, expected, "base64"));
}

for (const target of targets) {
  const name = `sherpa-onnx-${target}`;
  const entry = lock.packages?.[`node_modules/${name}`];
  if (!entry?.resolved || !entry.integrity) {
    console.error(`${name} is not in package-lock.json: no voice runtime for ${target}.`);
    process.exit(1);
  }
  const dest = path.join(root, "build", "tts-runtime", target);
  // Outside the folder that is shipped.
  const stamp = path.join(root, "build", "tts-runtime", `${target}.integrity`);
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === entry.integrity && fs.existsSync(path.join(dest, "sherpa-onnx.node"))) {
    console.log(`${name}@${entry.version}: already in place.`);
    continue;
  }

  const files = await unpack(name);

  // Only the native files: the addon and its libraries, nothing that could run as a script.
  const native = [...files].filter(([file]) => /^package\/[^/]+\.(node|dylib|dll|so(\.\d+)*)$/.test(file));
  if (!native.some(([file]) => file === "package/sherpa-onnx.node")) throw new Error(`${name}: sherpa-onnx.node missing from the package.`);
  fs.mkdirSync(dest, { recursive: true });
  for (const file of fs.readdirSync(dest, { withFileTypes: true })) {
    if (file.isFile()) fs.unlinkSync(path.join(dest, file.name));
  }
  for (const [file, data] of native) fs.writeFileSync(path.join(dest, path.basename(file)), data);
  fs.writeFileSync(stamp, entry.integrity);
  console.log(`${name}@${entry.version}: ${native.map(([file]) => path.basename(file)).join(", ")}`);
}

// Preserve the Node binding's relative require paths, isolated from Sherpa's ONNX library.
const node = lock.packages["node_modules/onnxruntime-node"];
const common = lock.packages["node_modules/onnxruntime-common"];
let runtime, api;
for (const target of targets) {
  const [os, arch] = target.split("-");
  const bin = `bin/napi-v6/${os === "win" ? "win32" : os}/${arch}/`;
  const library = os === "win" ? "onnxruntime.dll" : os === "darwin" ? `libonnxruntime.${node.version}.dylib` : `libonnxruntime.so.1`;
  const native = [bin + "onnxruntime_binding.node", bin + library];
  const dest = path.join(root, "build", "tts-runtime", target, "pocket");
  const stamp = path.join(root, "build", "tts-runtime", target + ".pocket.integrity");
  const integrity = [node.integrity, common.integrity].join("\n");
  if (fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8") === integrity && [...native, "package.json", "dist/index.js", "node_modules/onnxruntime-common/index.js"].every(file => fs.existsSync(path.join(dest, file)))) {
    console.log(`Pocket ${target}: already in place.`);
    continue;
  }
  runtime ??= await unpack("onnxruntime-node");
  api ??= await unpack("onnxruntime-common");
  for (const file of native) if (!runtime.has("package/" + file)) throw new Error(`Missing ${file}`);
  fs.rmSync(dest, { recursive: true, force: true });
  function write(file, data) {
    const out = path.join(dest, file);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, data);
  }
  write("package.json", JSON.stringify({ type: "commonjs", main: "dist/index.js" }));
  for (const [file, data] of runtime) {
    const name = file.slice("package/".length);
    if (native.includes(name) || /^dist\/[^/]+\.js$/.test(name)) write(name, data);
  }
  for (const [file, data] of api) {
    if (/^package\/dist\/cjs\/[\w./-]+\.js$/.test(file)) write(file.replace("package/dist/cjs/", "node_modules/onnxruntime-common/"), data);
  }
  fs.writeFileSync(stamp, integrity);
  console.log(`Pocket ${target} onnxruntime-node@${node.version}: ${native.join(", ")}`);
}

// Windows: the Pocket runtime needs Microsoft's C++ runtime, which a new PC does not have. Its files, copied from Visual
// Studio (their license allows it), go next to the addon: Windows looks there first, before any older copy on the PC.
const CRT_FILES = ["msvcp140.dll", "msvcp140_1.dll", "vcruntime140.dll", "vcruntime140_1.dll"];
/** The version ONNX Runtime was linked with: an older runtime can crash it. */
const CRT_MINIMUM = [14, 40];

function visualStudioRuntime() {
  if (process.platform !== "win32") throw new Error("The Windows runtime can only be prepared on Windows: it needs Visual Studio's C++ runtime.");
  const vswhere = path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer", "vswhere.exe");
  const { stdout } = spawnSync(vswhere, ["-products", "*", "-utf8", "-find", "VC\\Redist\\MSVC\\*\\x64\\Microsoft.VC*.CRT\\msvcp140.dll"], { encoding: "utf8" });
  const found = (stdout ?? "")
    .split(/\r?\n/)
    .map((file) => ({ dir: path.dirname(file), version: (/\\MSVC\\(\d+)\.(\d+)/.exec(file) ?? []).slice(1).map(Number) }))
    .filter(({ version: [major, minor] }) => major === CRT_MINIMUM[0] && minor >= CRT_MINIMUM[1])
    .sort((a, b) => b.version[1] - a.version[1]);
  if (!found[0]) throw new Error(`Visual Studio's C++ runtime ${CRT_MINIMUM.join(".")} or later was not found: install or update the C++ workload of Visual Studio.`);
  return found[0].dir;
}

for (const target of targets.filter((name) => name.startsWith("win-"))) {
  const crt = visualStudioRuntime();
  const dest = path.join(root, "build", "tts-runtime", target, "pocket", "bin", "napi-v6", "win32", target.split("-")[1]);
  for (const file of CRT_FILES) fs.copyFileSync(path.join(crt, file), path.join(dest, file));
  console.log(`Pocket ${target}: ${CRT_FILES.join(", ")} from ${crt}`);
}

// The npm packages omit Microsoft's license and third-party notices. sherpa-onnx carries a newer ONNX Runtime than Pocket,
// with other notices. scripts/licenses.mjs puts these files in the app.
const SHERPA_ONNXRUNTIME = "1.28.2";
for (const target of targets) {
  const dir = path.join(root, "build", "tts-runtime", target);
  const library = fs.readdirSync(dir).find((file) => /^(lib)?onnxruntime\./.test(file));
  if (!fs.readFileSync(path.join(dir, library)).includes(SHERPA_ONNXRUNTIME)) throw new Error(`${library} of ${target} is not ONNX Runtime ${SHERPA_ONNXRUNTIME}: update its notices.`);
}
const notices = {
  "onnxruntime.txt": [node.version, "LICENSE", "2f07c72751aed99790b8a4869cf2311df85a860b22ded05fa22803587a48922c"],
  "onnxruntime-notices-pocket.txt": [node.version, "ThirdPartyNotices.txt", "e9e90971a8e75a9a8ac0c6412e29c1202d079998389915aa485f46c816c3b4cc"],
  "onnxruntime-notices-sherpa.txt": [SHERPA_ONNXRUNTIME, "ThirdPartyNotices.txt", "0e07b95f3a8d6230037707c5c4a2b554d12c4cb67369669ac255635528ffcee2"],
};
for (const [name, [version, file, digest]] of Object.entries(notices)) {
  const cached = path.join(root, "build", "tts-runtime", "licenses", name);
  const valid = data => createHash("sha256").update(data).digest("hex") === digest;
  if (!fs.existsSync(cached) || !valid(fs.readFileSync(cached))) {
    fs.mkdirSync(path.dirname(cached), { recursive: true });
    fs.writeFileSync(cached, await download(`https://raw.githubusercontent.com/microsoft/onnxruntime/v${version}/${file}`, "sha256", digest, "hex"));
  }
}
