import { resolve } from "node:path";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Trois parties : "main" (Node, fenetres et fichiers), "preload" (pont securise),
// "renderer" (l'interface React). Le moteur de calcul (src/) est partage.
export default defineConfig({
  main: {
    build: {
      rolldownOptions: { input: { index: resolve("app/main/index.ts") } },
    },
  },
  preload: {
    build: {
      rolldownOptions: {
        input: { index: resolve("app/preload/index.ts") },
        // Format CommonJS : obligatoire pour un preload en mode "sandbox" (plus sur).
        output: { format: "cjs", entryFileNames: "[name].cjs" },
      },
    },
  },
  renderer: {
    root: "app/renderer",
    resolve: { alias: { "@": resolve("app/renderer/src") } },
    build: {
      rolldownOptions: { input: { index: resolve("app/renderer/index.html") } },
    },
    plugins: [react(), tailwindcss()],
  },
});
