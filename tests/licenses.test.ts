import fs from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error: a packaging script, in plain JavaScript.
import * as licenses from "../scripts/licenses.mjs";

/**
 * Riders must find the license of everything they receive. `npm run build` compares the packages of the real app with the
 * notices; this checks that comparison, and what is written by hand and could go out of date.
 */

interface Package { name: string; version: string; identifier: string; text?: string }
const noticeProblems = licenses.noticeProblems as (packages: Package[], notices: string) => string[];
const packagesText = licenses.packagesText as (packages: Package[]) => string;

const NOTICES = fs.readFileSync("THIRD_PARTY_NOTICES.md", "utf8");
const { packages: lock } = JSON.parse(fs.readFileSync("package-lock.json", "utf8")) as { packages: Record<string, { version: string }> };

const pack = (name: string, identifier = "MIT", text = `Copyright ${name}`): Package => ({ name, version: "1.2.3", identifier, text });

describe("comparison of the packages with the notices", () => {
  const notices = `## Packages built into the app

| Package | License |
| --- | --- |
| [\`react\`, \`react-dom\`](https://example.com) | MIT |
| \`@radix-ui/*\` | MIT |

## Electron

| \`elsewhere\` | MIT |
`;
  const complete = [pack("react"), pack("react-dom"), pack("@radix-ui/react-slot")];

  it("accepts packages that all have a text and a row", () => {
    expect(noticeProblems(complete, notices)).toEqual([]);
  });

  it.each([
    ["without a row", [...complete, pack("elsewhere")], "elsewhere has no row in THIRD_PARTY_NOTICES.md"],
    ["without a license text", [...complete.slice(1), pack("react", "MIT", "")], "react has no license text"],
    ["whose license changed", [...complete.slice(1), pack("react", "GPL-3.0")], "react is now under GPL-3.0, not the license of its row in THIRD_PARTY_NOTICES.md"],
    ["that left the app", complete.slice(1), "react is in THIRD_PARTY_NOTICES.md but not in the app"],
  ])("reports a package %s", (_, packages, problem) => {
    expect(noticeProblems(packages, notices)).toEqual([problem]);
  });
});

describe("license texts", () => {
  it("gives each text once, under the names of its packages", () => {
    const text = packagesText([pack("one", "MIT", "Same words\n"), pack("two", "ISC", "Other words"), pack("three", "MIT", "Same words")]);
    expect(text.match(/Same words/g)).toHaveLength(1);
    expect(text.indexOf("three 1.2.3 (MIT)")).toBeLessThan(text.indexOf("Same words"));
    expect(text).toContain("two 1.2.3 (ISC)");
  });

  it("describes the version of sherpa-onnx that the app carries", () => {
    // On an update, read its cmake folder again: the libraries compiled into it, their versions and their licenses.
    expect(fs.readFileSync("licenses/sherpa-onnx.txt", "utf8").split(/\r?\n/)[0]).toBe(`sherpa-onnx ${lock["node_modules/sherpa-onnx-node"]!.version}`);
  });
});

describe("notices", () => {
  it("lists every model the app downloads, at its pinned revision", () => {
    const sources = ["app/shared/neuralVoice.ts", "app/shared/screen.ts", "app/main/parakeet.ts"].map((file) => fs.readFileSync(file, "utf8")).join("\n");
    const models = [...sources.matchAll(/https:\/\/huggingface\.co\/([^/]+\/[^/]+)\/resolve\/([0-9a-f]{40})\//g)].map(([, repository, revision]) => `https://huggingface.co/${repository}/tree/${revision}`);
    expect(models.length).toBeGreaterThan(5);
    expect(models.filter((model) => !NOTICES.includes(model))).toEqual([]);
  });
});
