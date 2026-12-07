import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

/**
 * Puts the sherpa-onnx native runtime (the addon and its ONNX Runtime library) for each target in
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

  const res = await fetch(entry.resolved);
  if (!res.ok) throw new Error(`${entry.resolved}: HTTP ${res.status}`);
  const tarball = Buffer.from(await res.arrayBuffer());
  const [algorithm, expected] = entry.integrity.split("-", 2);
  const actual = createHash(algorithm).update(tarball).digest("base64");
  if (actual !== expected) throw new Error(`${name}: integrity mismatch, refusing the download.`);

  // Only the native files: the addon and its libraries, nothing that could run as a script.
  const native = [...untar(tarball)].filter(([file]) => /^package\/[^/]+\.(node|dylib|dll|so(\.\d+)*)$/.test(file));
  if (!native.some(([file]) => file === "package/sherpa-onnx.node")) throw new Error(`${name}: sherpa-onnx.node missing from the package.`);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  for (const [file, data] of native) fs.writeFileSync(path.join(dest, path.basename(file)), data);
  fs.writeFileSync(stamp, entry.integrity);
  console.log(`${name}@${entry.version}: ${native.map(([file]) => path.basename(file)).join(", ")}`);
}
