/**
 * Gathers the licenses of everything inside the installers.
 *
 *   node scripts/licenses.mjs    after a build: each package in out/ must have a license text and a row in
 *                                THIRD_PARTY_NOTICES.md (part of `npm run build`)
 *
 * electron-builder also calls this file once the app is assembled (`afterPack`), to put the texts in the `licenses` folder
 * of its resources. Inside app.asar, where the packages' own files would go, nobody can open them.
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = (...file) => fs.readFileSync(path.join(root, ...file), "utf8");

/** The packages built into out/, with their license texts. */
export function bundledPackages() {
  // Vite lists the packages of the scripts (build.license in electron.vite.config.ts), not those of the style sheets.
  const scripts = ["main", "preload", "renderer"].flatMap((part) => JSON.parse(read("out", part, "licenses.json")));
  const styles = path.join("app", "renderer", "src", "styles");
  const imported = fs.readdirSync(path.join(root, styles)).flatMap((file) => [...read(styles, file).matchAll(/@import "((?:@[^/"]+\/)?[^./"][^/"]*)/g)].map((m) => m[1]));
  return [
    ...scripts,
    ...imported.map((name) => {
      const folder = path.join("node_modules", name);
      const { version, license } = JSON.parse(read(folder, "package.json"));
      const file = fs.readdirSync(path.join(root, folder)).find((f) => /^(licen[cs]e|copying)/i.test(f));
      return { name, version, identifier: license, text: file && read(folder, file) };
    }),
  ];
}

/** Where the notices differ from these packages, built into the app or into the Grok Build plugin. */
export function noticeProblems(packages, notices, place = "the app") {
  const section = new RegExp(`^## Packages built into ${place}$(.*?)^## `, "ms").exec(notices)?.[1] ?? "";
  const rows = section.split("\n").filter((line) => line.startsWith("|")).map((line) => ({ line, names: [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1]) }));
  const covers = (listed, name) => (listed.endsWith("*") ? name.startsWith(listed.slice(0, -1)) : listed === name);
  const leftOver = rows.flatMap(({ names }) => names).filter((listed) => !packages.some(({ name }) => covers(listed, name)));
  return [
    ...packages.flatMap(({ name, identifier, text }) => {
      const row = rows.find(({ names }) => names.some((listed) => covers(listed, name)));
      return [
        ...(text ? [] : [`${name} has no license text`]),
        ...(!row ? [`${name} has no row in THIRD_PARTY_NOTICES.md`] : row.line.includes(identifier) ? [] : [`${name} is now under ${identifier}, not the license of its row in THIRD_PARTY_NOTICES.md`]),
      ];
    }),
    ...leftOver.map((listed) => `${listed} is in THIRD_PARTY_NOTICES.md but not in ${place}`),
  ];
}

/** One text for all the packages; those under the same words share them. */
export function packagesText(packages) {
  const line = "=".repeat(100);
  return [...Map.groupBy(packages, ({ text }) => text.trim())]
    .map(([text, sharing]) => `${line}\n${sharing.map(({ name, version, identifier }) => `${[name, version].filter(Boolean).join(" ")} (${identifier})`).join("\n")}\n${line}\n\n${text}\n`)
    .join("\n");
}

/** electron-builder's afterPack hook. Any missing text stops the packaging. */
export default async function writeLicenses({ appOutDir, electronPlatformName, packager }) {
  if (electronPlatformName !== "darwin" && electronPlatformName !== "win32") return;
  const resources = packager.getResourcesDir(appOutDir);
  const folder = path.join(resources, "licenses");
  fs.mkdirSync(folder, { recursive: true });

  fs.copyFileSync(path.join(root, "LICENSE"), path.join(folder, "Borduro.txt"));
  fs.copyFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), path.join(folder, "THIRD_PARTY_NOTICES.txt"));
  const components = path.join("app", "renderer", "src", "components");
  fs.writeFileSync(path.join(folder, "packages.txt"), packagesText([
    ...bundledPackages(),
    { name: "shadcn/ui", identifier: "MIT", text: read(components, "ui", "LICENSE.md") },
    { name: "AffectUI", identifier: "MIT", text: read(components, "affectui", "LICENSE.md") },
  ]));

  // electron-builder puts these two beside the app on Windows and in its resources on macOS.
  const electron = electronPlatformName === "darwin" ? resources : appOutDir;
  fs.renameSync(path.join(electron, "LICENSE.electron.txt"), path.join(folder, "electron.txt"));
  fs.renameSync(path.join(electron, "LICENSES.chromium.html"), path.join(folder, "chromium.html"));

  fs.renameSync(path.join(resources, "whisper", "LICENSE-whisper.cpp.txt"), path.join(folder, "whisper.cpp.txt"));
  // sherpa-onnx and Supertonic 3, then the ONNX Runtime texts of scripts/fetch-tts-runtime.mjs.
  fs.cpSync(path.join(root, "licenses"), folder, { recursive: true });
  fs.cpSync(path.join(root, "build", "tts-runtime", "licenses"), folder, { recursive: true });
}

if (path.basename(process.argv[1] ?? "") === "licenses.mjs") {
  const problems = noticeProblems(bundledPackages(), read("THIRD_PARTY_NOTICES.md"));
  if (problems.length > 0) {
    console.error(`Licenses:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
    process.exit(1);
  }
}
