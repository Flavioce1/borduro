/**
 * Checks the two files Grok Build reads to install the plugin and start its server.
 *
 *   node scripts/check-grok-plugin.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";

const plugin = path.resolve(import.meta.dirname, "..", "plugins", "grok");
const problems = [];

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(path.join(plugin, file), "utf8")) ?? {};
  } catch (error) {
    problems.push(`${file}: ${error.message}`);
    return undefined;
  }
}

function expectField(file, field, value, valid, expected) {
  if (!valid) problems.push(`${file}: ${field} is ${JSON.stringify(value)}, expected ${expected}`);
}

const manifest = readJson(".grok-plugin/plugin.json");
if (manifest) {
  const check = (field, value, valid, expected) => expectField("plugin.json", field, value, valid, expected);
  const exactly = (field, value, expected) => check(field, value, value === expected, JSON.stringify(expected));
  const { name, version, description, author, homepage, license, keywords } = manifest;
  exactly("name", name, "borduro");
  check("version", version, typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version), "a version such as 1.2.3");
  check("description", description, typeof description === "string" && description.trim() !== "", "a text");
  exactly("author.name", author?.name, "Flavien Hue");
  exactly("homepage", homepage, "https://github.com/Flavioce1/borduro");
  exactly("license", license, "MIT");
  check(
    "keywords",
    keywords,
    Array.isArray(keywords) && keywords.length > 0 && keywords.every((k) => typeof k === "string" && k.startsWith("borduro")),
    "a list of keywords that start with borduro",
  );
}

const mcp = readJson(".mcp.json");
if (mcp) {
  // Nothing else: no other server, no environment variable, no address.
  const expected = { mcpServers: { borduro: { command: "node", args: ["${GROK_PLUGIN_ROOT}/server/borduro-mcp.mjs"] } } };
  const same = isDeepStrictEqual(mcp, expected);
  expectField(".mcp.json", "the content", mcp, same, JSON.stringify(expected));
  // Byte for byte what scripts/build-grok-plugin.mjs writes.
  const text = fs.readFileSync(path.join(plugin, ".mcp.json"), "utf8");
  if (same && text !== `${JSON.stringify(expected, null, 2)}\n`) {
    problems.push(".mcp.json is not written as the build writes it: run npm run build:grok-plugin");
  }
}

if (!fs.existsSync(path.join(plugin, "server", "borduro-mcp.mjs"))) {
  problems.push("server/borduro-mcp.mjs is missing: run npm run build:grok-plugin");
}

if (problems.length > 0) {
  console.error(`Grok Build plugin:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}
