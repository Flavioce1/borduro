import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Three parts: "main" (Node, windows and files), "preload" (secure bridge),
// "renderer" (the React UI). The computation engine (src/) is shared.
// The main part has a utility process entry for each voice engine and for the reader of the game's screen.

// Each part lists the packages built into it, for scripts/licenses.mjs. The list stays out of the installers.
const license = { fileName: "licenses.json" };

export default defineConfig({
  main: {
    build: {
      license,
      // Like the window's packages, the ride file reader goes into the built files: installers leave node_modules out.
      externalizeDeps: { exclude: ["fit-file-parser"] },
      rolldownOptions: {
        input: {
          index: resolve("app/main/index.ts"),
          neuralVoiceWorker: resolve("app/main/neuralVoiceWorker.ts"),
          pocketVoiceWorker: resolve("app/main/pocketVoiceWorker.ts"),
          parakeetWorker: resolve("app/main/parakeetWorker.ts"),
          screenWorker: resolve("app/main/screenWorker.ts"),
        },
      },
    },
  },
  preload: {
    build: {
      license,
      rolldownOptions: {
        input: { index: resolve("app/preload/index.ts") },
        // CommonJS format: required for a preload in "sandbox" mode (safer).
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: "app/renderer",
    resolve: { alias: { "@": resolve("app/renderer/src") } },
    build: {
      license,
      // Minified: the 3D scene (three.js, loaded on demand) would otherwise more than double what the window parses.
      minify: true,
      rolldownOptions: { input: { index: resolve("app/renderer/index.html") } },
    },
    plugins: [react(), tailwindcss()],
  },
});
