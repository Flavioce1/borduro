import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": resolve("app/renderer/src") } },
  test: {
    projects: [
      { extends: true, test: { name: "code", include: ["tests/*.test.ts"] } },
      // The real screens in a simulated page: what the rider reads and clicks, without styles nor layout.
      { extends: true, test: { name: "screens", include: ["tests/screens/*.test.tsx"], environment: "jsdom", setupFiles: ["tests/screens/setup.ts"] } },
    ],
    coverage: {
      // The deterministic code: every number the coach says comes from here. The screens have tests of their own (tests/screens) and the end-to-end test.
      include: ["src/**/*.ts", "server/**/*.ts"],
      exclude: ["server/index.ts"],
      thresholds: { lines: 95, functions: 95, branches: 85 },
    },
  },
});
