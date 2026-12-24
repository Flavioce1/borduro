import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      // The deterministic code: every number the coach says comes from here. The screens are checked by the end-to-end test.
      include: ["src/**/*.ts", "server/**/*.ts"],
      exclude: ["server/index.ts"],
      thresholds: { lines: 95, functions: 95, branches: 85 },
    },
  },
});
