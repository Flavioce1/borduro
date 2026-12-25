// electron-builder beforePack hook: an installer without whisper-cli would leave riders without voice
// questions, so packaging stops if the binary for this platform and architecture was not built. On Windows it also
// stops without Microsoft's C++ runtime: the app would work on the computer that built it, and not on a new PC.
const fs = require("node:fs");
const path = require("node:path");

// electron-builder's Arch enum.
const ARCH = { 0: "ia32", 1: "x64", 2: "armv7l", 3: "arm64", 4: "universal" };

exports.default = async function checkBundledWhisper(context) {
  const platform = context.electronPlatformName;
  const arch = ARCH[context.arch] ?? String(context.arch);
  if (platform !== "darwin" && platform !== "win32") return;
  const binary = path.join(__dirname, "..", "..", "resources", "whisper", `${platform}-${arch}`, platform === "win32" ? "whisper-cli.exe" : "whisper-cli");
  if (!fs.existsSync(binary)) {
    const hint = platform === "darwin" && arch !== process.arch ? ` -- --arch ${arch}` : "";
    throw new Error(`${path.relative(process.cwd(), binary)} is missing: run \`npm run whisper:build${hint}\` before packaging.`);
  }
  const addon = path.join(__dirname, "..", "..", "build", "tts-runtime", `win-${arch}`, "pocket", "bin", "napi-v6", "win32", arch);
  if (platform === "win32" && !fs.existsSync(path.join(addon, "msvcp140.dll"))) {
    throw new Error(`The C++ runtime is missing: run \`node scripts/fetch-tts-runtime.mjs win-${arch}\` before packaging.`);
  }
};
