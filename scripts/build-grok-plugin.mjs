/**
 * Builds the server of the Grok Build plugin into one file that needs nothing but Node.js, and the file that declares it.
 *
 *   npm run build:grok-plugin    plugins/grok/src/ and the code it imports → plugins/grok/server/ and plugins/grok/.mcp.json
 *
 * The result is committed, since a plugin is installed as it is in the repository, and CI compares it with a fresh build:
 * the same sources must give the same bytes on macOS, Windows and Linux.
 */
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { noticeProblems, packagesText } from "./licenses.mjs";

const root = path.resolve(import.meta.dirname, "..");
const plugin = path.join(root, "plugins", "grok");
const server = path.join(plugin, "server");
const BUNDLE = "borduro-mcp.mjs";
// A checkout on Windows may turn the line ends of the sources into CRLF.
const write = (name, text) => fs.writeFileSync(path.join(server, name), text.replaceAll("\r\n", "\n"));

const HEADER = `/**
 * The local server of the Borduro plugin for Grok Build. Generated file: do not edit.
 *
 * Sources: plugins/grok/src/ and src/ in https://github.com/Flavioce1/borduro
 * To rebuild it, in that repository: npm ci, then npm run build:grok-plugin
 * Licenses of the packages inside: LICENSES.txt, next to this file.
 */`;

const { outputFiles, metafile } = await build({
  absWorkingDir: root,
  entryPoints: ["plugins/grok/src/borduro-mcp.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  charset: "utf8",
  // Readable on purpose: nothing is minified, and each part keeps the path of its source.
  minify: false,
  legalComments: "inline",
  banner: { js: HEADER },
  metafile: true,
  write: false,
  logLevel: "warning",
});

/** The packages that end up in the file, with their license texts. */
const [output] = Object.values(metafile.outputs);
const used = Object.entries(output.inputs).filter(([, { bytesInOutput }]) => bytesInOutput > 0);
const names = new Set(used.flatMap(([file]) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1] ?? []));
const packages = [...names].sort().map((name) => {
  const folder = path.join(root, "node_modules", name);
  const { version, license } = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
  const file = fs.readdirSync(folder).find((f) => /^(licen[cs]e|copying)/i.test(f));
  return { name, version, identifier: license, text: file && fs.readFileSync(path.join(folder, file), "utf8") };
});
const notices = fs.readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8").replaceAll("\r\n", "\n");
const problems = noticeProblems(packages, notices, "the Grok Build plugin");
if (problems.length > 0) {
  console.error(`Licenses:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}

fs.mkdirSync(server, { recursive: true });
write(BUNDLE, outputFiles[0].text);
write("LICENSES.txt", packagesText(packages));

// .mcp.json is a generated file: change it here, not by hand. Grok Build itself replaces ${GROK_PLUGIN_ROOT}.
const declaration = { mcpServers: { borduro: { command: "node", args: [`\${GROK_PLUGIN_ROOT}/server/${BUNDLE}`] } } };
fs.writeFileSync(path.join(plugin, ".mcp.json"), `${JSON.stringify(declaration, null, 2)}\n`);

console.log(`plugins/grok/server/${BUNDLE}:${Math.round(output.bytes / 1024)} KB, with ${[...names].sort().join(", ")}`);
