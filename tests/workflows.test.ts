import fs from "node:fs";
import { describe, expect, it } from "vitest";

/** The checks on GitHub run code from hundreds of packages: a job added later must be as careful as the others. */

const steps = fs.readdirSync(".github/workflows").flatMap((file) =>
  fs.readFileSync(`.github/workflows/${file}`, "utf8").split(/^ +- (?=\w+:)/m).slice(1).map((step) => ({ file, step })),
);

describe("GitHub workflows", () => {
  it("keep no GitHub token on disk after fetching the code", () => {
    const checkouts = steps.filter(({ step }) => step.startsWith("uses: actions/checkout@"));
    expect(checkouts.length).toBeGreaterThan(0);
    expect(checkouts.filter(({ step }) => !step.includes("persist-credentials: false"))).toEqual([]);
  });
});
