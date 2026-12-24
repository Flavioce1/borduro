/**
 * Keeps tsx and what it needs from package-lock.json, for the Docker image: `npm ci` then installs exactly those files,
 * each checked against its recorded hash. `npm install tsx@<version>` would pick esbuild again on every build, unchecked.
 *
 *   node server/lock-tsx.mjs <package-lock.json> <folder that receives package.json and package-lock.json>
 */
import fs from "node:fs";
import path from "node:path";

const [lockFile, dest] = process.argv.slice(2);
const { lockfileVersion, packages } = JSON.parse(fs.readFileSync(lockFile, "utf8"));

const kept = {};
const keep = (name) => {
  const key = `node_modules/${name}`;
  if (kept[key]) return;
  // Everything in the project's lockfile is a development tool or an app library: here, tsx is needed to run.
  const { dev, devOptional, ...entry } = packages[key] ?? {};
  if (!entry.integrity) throw new Error(`${name} has no hash in ${lockFile}.`);
  kept[key] = entry;
  for (const needed of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
    if (packages[`${key}/node_modules/${needed}`]) throw new Error(`${name} has its own copy of ${needed}: handle it here first.`);
    keep(needed);
  }
};
keep("tsx");

const project = { name: "borduro-server", private: true, type: "module", dependencies: { tsx: kept["node_modules/tsx"].version } };
const write = (file, content) => fs.writeFileSync(path.join(dest, file), JSON.stringify(content, null, 2));
write("package.json", project);
write("package-lock.json", { name: project.name, lockfileVersion, requires: true, packages: { "": project, ...kept } });
