#!/usr/bin/env node
/**
 * Builds the whisper-cli binary that ships inside the app, from a pinned whisper.cpp release.
 *
 *   npm run whisper:build                 # this computer's platform and architecture
 *   npm run whisper:build -- --arch x64   # macOS only: cross-build the Intel binary on Apple Silicon
 *   npm run whisper:build -- --force      # rebuild even if the output is up to date
 *
 * Output: resources/whisper/<platform>-<arch>/whisper-cli[.exe], next to whisper.cpp's licence and a
 * build-info.json. electron-builder copies that folder to <resources>/whisper (see electron-builder.yml).
 *
 * The binary is a single file: whisper.cpp and ggml are linked statically, OpenMP is off (it would need a
 * runtime library), and on Windows the C runtime is linked statically too. On Apple Silicon the Metal
 * backend is on, with its shaders embedded in the binary. Intel builds (macOS x64, Windows x64) use the CPU
 * with AVX2, which every x64 Mac and nearly every Windows PC from 2013 on has.
 *
 * Needs git, CMake 3.21+ and a C++ compiler (Xcode command line tools, or Visual Studio 2022 with the
 * C++ workload). Set CMAKE to use a CMake that is not on the PATH.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WHISPER_CPP } from "./version.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const platform = process.platform;
const arch = option("arch") ?? process.arch;
const force = flag("force");
if (!["darwin", "win32", "linux"].includes(platform)) fail(`Unsupported platform ${platform}.`);
if (!["arm64", "x64"].includes(arch)) fail(`Unsupported architecture ${arch}.`);
if (arch !== process.arch && platform !== "darwin") fail("Cross-building is only supported on macOS (--arch x64 on Apple Silicon).");

const exe = platform === "win32" ? ".exe" : "";
const outDir = path.join(root, "resources", "whisper", `${platform}-${arch}`);
const outBin = path.join(outDir, `whisper-cli${exe}`);
const infoFile = path.join(outDir, "build-info.json");
// Sources and build trees: under node_modules/.cache, ignored by Git and by the test runner.
const cacheDir = process.env.WHISPER_BUILD_DIR ?? path.join(root, "node_modules", ".cache", "whisper.cpp");
const srcDir = path.join(cacheDir, `src-${WHISPER_CPP.version}`);
const buildDir = path.join(cacheDir, `build-${WHISPER_CPP.version}-${platform}-${arch}`);
const cmake = process.env.CMAKE ?? "cmake";

// Windows hands a program its arguments in the system's own code page (1252 in western Europe), while whisper.cpp reads
// the path of the model as UTF-8: it crashed for a rider whose folder is C:\Users\Éloïse. This manifest asks for UTF-8.
const UTF8_MANIFEST = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
</assembly>
`;

const cmakeFlags = [
  "-DCMAKE_BUILD_TYPE=Release",
  "-DBUILD_SHARED_LIBS=OFF",
  "-DWHISPER_BUILD_TESTS=OFF",
  "-DWHISPER_BUILD_SERVER=OFF",
  "-DWHISPER_BUILD_EXAMPLES=ON",
  "-DWHISPER_SDL2=OFF",
  "-DWHISPER_CURL=OFF",
  "-DGGML_NATIVE=OFF",
  "-DGGML_OPENMP=OFF",
  "-DGGML_CCACHE=OFF",
  ...(platform === "darwin"
    ? [
        `-DCMAKE_OSX_ARCHITECTURES=${arch === "x64" ? "x86_64" : "arm64"}`,
        // Older than what the app itself asks for: 13.4 (electron-builder.yml).
        "-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0",
        `-DGGML_METAL=${arch === "arm64" ? "ON" : "OFF"}`,
        "-DGGML_METAL_EMBED_LIBRARY=ON",
        "-DGGML_BLAS=ON",
      ]
    : []),
  ...(platform === "win32"
    ? ["-A", "x64", "-DCMAKE_POLICY_DEFAULT_CMP0091=NEW", "-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded"]
    : []),
  ...(arch === "x64" ? ["-DGGML_AVX=ON", "-DGGML_AVX2=ON", "-DGGML_FMA=ON", "-DGGML_F16C=ON", "-DGGML_BMI2=ON"] : []),
];
const fingerprint = sha256(JSON.stringify({ ...WHISPER_CPP, platform, arch, cmakeFlags, ...(platform === "win32" && { manifest: UTF8_MANIFEST }) }));

function fail(message) {
  console.error(`whisper:build: ${message}`);
  process.exit(1);
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function run(cmd, cmdArgs, options = {}) {
  console.log(`> ${cmd} ${cmdArgs.join(" ")}`);
  const res = spawnSync(cmd, cmdArgs, { stdio: "inherit", ...options });
  if (res.error) fail(`${cmd} could not start (${res.error.message}).`);
  if (res.status !== 0) fail(`${cmd} exited with code ${res.status}.`);
}

function capture(cmd, cmdArgs, options = {}) {
  const res = spawnSync(cmd, cmdArgs, { encoding: "utf8", ...options });
  return { ok: !res.error && res.status === 0, out: `${res.stdout ?? ""}${res.stderr ?? ""}`.trim(), error: res.error };
}

function upToDate() {
  if (force || !fs.existsSync(outBin) || !fs.existsSync(infoFile)) return false;
  try {
    const info = JSON.parse(fs.readFileSync(infoFile, "utf8"));
    return info.fingerprint === fingerprint && info.sha256 === sha256(fs.readFileSync(outBin));
  } catch {
    return false;
  }
}

if (upToDate()) {
  console.log(`whisper-cli ${WHISPER_CPP.version} is up to date: ${path.relative(root, outBin)}`);
  process.exit(0);
}

const cmakeVersion = capture(cmake, ["--version"]);
if (!cmakeVersion.ok) {
  fail(
    "CMake was not found. Install it (macOS: `brew install cmake` or `pip install cmake`; Windows: " +
      "`winget install Kitware.CMake`), or set CMAKE to its path. On macOS with Homebrew's whisper-cpp installed, " +
      "the app also finds that binary without this step.",
  );
}

// Source: a shallow clone of the release tag, checked against the pinned commit.
if (!fs.existsSync(path.join(srcDir, "CMakeLists.txt"))) {
  fs.rmSync(srcDir, { recursive: true, force: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  run("git", ["-c", "advice.detachedHead=false", "clone", "--depth", "1", "--branch", WHISPER_CPP.version, WHISPER_CPP.repository, srcDir]);
}
const head = capture("git", ["rev-parse", "HEAD"], { cwd: srcDir });
if (!head.ok || head.out !== WHISPER_CPP.commit) {
  fs.rmSync(srcDir, { recursive: true, force: true });
  fail(`whisper.cpp ${WHISPER_CPP.version} is at commit ${head.out || "?"}, expected ${WHISPER_CPP.commit}. The tag moved; check it before updating scripts/whisper/version.mjs.`);
}

const manifestFlags = [];
if (platform === "win32") {
  const manifestFile = path.join(cacheDir, "utf8.manifest");
  fs.writeFileSync(manifestFile, UTF8_MANIFEST);
  manifestFlags.push(`-DCMAKE_EXE_LINKER_FLAGS=/MANIFEST:EMBED /MANIFESTINPUT:"${manifestFile}"`);
}
run(cmake, ["-S", srcDir, "-B", buildDir, ...cmakeFlags, ...manifestFlags]);
run(cmake, ["--build", buildDir, "--config", "Release", "--target", "whisper-cli", "--parallel", String(os.availableParallelism())]);

const built = [path.join(buildDir, "bin", `whisper-cli${exe}`), path.join(buildDir, "bin", "Release", `whisper-cli${exe}`)].find((p) =>
  fs.existsSync(p),
);
if (!built) fail(`whisper-cli${exe} not found in ${buildDir}/bin.`);

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.copyFileSync(built, outBin);
fs.chmodSync(outBin, 0o755);
fs.copyFileSync(path.join(srcDir, "LICENSE"), path.join(outDir, "LICENSE-whisper.cpp.txt"));

if (platform === "darwin") {
  // Only system libraries and frameworks may be linked: anything else would be missing on the rider's Mac.
  const libs = capture("otool", ["-L", outBin]);
  const foreign = libs.out
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(" ")[0])
    .filter((lib) => lib && !lib.startsWith("/usr/lib/") && !lib.startsWith("/System/Library/"));
  if (foreign.length > 0) fail(`whisper-cli links non-system libraries: ${foreign.join(", ")}`);
  // Apple Silicon refuses unsigned code; the linker signs arm64 ad hoc, this also covers the x64 binary.
  // A real Developer ID signature replaces it when electron-builder signs the app.
  run("codesign", ["--force", "--sign", "-", outBin]);
}

if (platform === "win32" && !fs.readFileSync(outBin).includes("activeCodePage")) fail("whisper-cli.exe was linked without its UTF-8 manifest.");

// Smoke test: the binary starts and prints its usage (also checks a cross-built x64 binary under Rosetta).
const smoke = capture(outBin, ["--help"], { timeout: 30_000 });
if (!/usage:/i.test(smoke.out)) {
  if (arch !== process.arch) console.warn(`Could not run the ${arch} binary on this ${process.arch} computer (Rosetta missing?); skipping the smoke test.`);
  else fail(`whisper-cli did not start: ${smoke.error?.message ?? smoke.out.slice(0, 500)}`);
}

const info = {
  version: WHISPER_CPP.version,
  commit: WHISPER_CPP.commit,
  platform,
  arch,
  cmakeFlags,
  fingerprint,
  sha256: sha256(fs.readFileSync(outBin)),
  bytes: fs.statSync(outBin).size,
};
fs.writeFileSync(infoFile, `${JSON.stringify(info, null, 2)}\n`);
console.log(`Built ${path.relative(root, outBin)} (${(info.bytes / 1e6).toFixed(1)} MB, whisper.cpp ${WHISPER_CPP.version}).`);
