import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** The documentation points at the code in many places: a file moved or renamed must not leave a dead link behind. */

const DOCUMENTS = [...fs.readdirSync(".").filter((f) => f.endsWith(".md")), ...fs.readdirSync("docs").filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)]
  // Working notes kept out of the repository (.gitignore) may lie here too.
  .filter((f) => !["CLAUDE.md", "docs/PRD.md"].includes(f));

/** Anchor of a heading, as GitHub makes it. */
const anchor = (heading: string) =>
  heading
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
const anchors = (file: string) => [...fs.readFileSync(file, "utf8").matchAll(/^#{1,6} (.+)$/gm)].map((m) => anchor(m[1]!));

describe("documentation", () => {
  it.each(DOCUMENTS)("has no dead link in %s", (document) => {
    const dead = [...fs.readFileSync(document, "utf8").matchAll(/\]\((?!https?:|mailto:)([^)\s#]*)(?:#([^)\s]+))?\)/g)].filter(([, file, hash]) => {
      const target = file ? path.join(path.dirname(document), file) : document;
      return !fs.existsSync(target) || (hash !== undefined && !anchors(target).includes(hash));
    });
    expect(dead.map(([link]) => link)).toEqual([]);
  });

  it("has no dead link to the repository in the release notes", () => {
    // They are read on the Releases page, where a relative link leads nowhere.
    const notes = fs.readdirSync("docs/releases").map((f) => fs.readFileSync(`docs/releases/${f}`, "utf8")).join("\n");
    const files = [...notes.matchAll(/Flavioce1\/borduro\/(?:blob\/)?main\/([^)"\s#]+)/g)].map((m) => m[1]!);
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => !fs.existsSync(f))).toEqual([]);
  });

  it("only names npm commands that exist", () => {
    const { scripts } = JSON.parse(fs.readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    const unknown = DOCUMENTS.flatMap((document) => [...fs.readFileSync(document, "utf8").matchAll(/npm run ([a-z][\w:-]*)/g)].map((m) => m[1]!)).filter((name) => !(name in scripts));
    expect(unknown).toEqual([]);
  });

  it("gives the results of the evaluation in the README, not older ones", () => {
    /** The numbers in the rows of the table of results of a document, link targets left out. */
    const figures = (document: string) => {
      const table = /^\| Part \| Result .*\n(?:\|.*\n)+/m.exec(fs.readFileSync(document, "utf8").replace(/\r/g, ""))?.[0] ?? "";
      return [...table.replace(/\]\([^)]*\)/g, "]").matchAll(/−?\d+(?:\.\d+)?/g)].map(([figure]) => figure);
    };
    const measured = figures("docs/EVALUATION.md");
    const summary = figures("README.md");
    expect(summary.length).toBeGreaterThan(0);
    expect(summary.filter((figure) => !measured.includes(figure))).toEqual([]);
  });
});
