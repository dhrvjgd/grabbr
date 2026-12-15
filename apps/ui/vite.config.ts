import path from "path";

import { svelte, vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

import { electrobunViteAliases } from "../desktop/.hutch/devkit/api/config/electrobun-vite.ts";

export default defineConfig({
  resolve: {
    alias: [
      { find: "#lib", replacement: path.resolve("./src/lib") },
      ...electrobunViteAliases(path.resolve("../desktop/.hutch/devkit")),
    ],
  },
  build: { outDir: "../desktop/dist", emptyOutDir: true },
  plugins: [
    tailwindcss({ optimize: { minify: true } }),
    svelte({
      configFile: false,
      preprocess: vitePreprocess(),
      compilerOptions: { runes: true },
    }),
  ],
});
