import path from "node:path";

import { svelte, vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "electron-vite";

export default defineConfig({
  main: {
    build: {
      minify: "oxc",
      externalizeDeps: {
        exclude: ["@grabbr/contracts", "@grabbr/shared", "effect"],
      },
    },
  },
  preload: {
    build: {
      externalizeDeps: {
        exclude: ["@grabbr/contracts"],
      },
    },
  },
  renderer: {
    resolve: {
      alias: {
        "#lib": path.resolve("src/renderer/src/lib"),
      },
    },
    plugins: [
      tailwindcss({ optimize: { minify: true } }),
      svelte({
        configFile: false,
        preprocess: vitePreprocess(),
        compilerOptions: { runes: true },
      }),
    ],
  },
});
