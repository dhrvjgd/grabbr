/// <reference types="bun" />

import adapter from "@sveltejs/adapter-static";
import { enhancedImages } from "@sveltejs/enhanced-img";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

export default defineConfig({
  server: {
    // Bun’s global store symlinks the font outside the Vite workspace.
    fs: {
      allow: [
        Bun.resolveSync(
          "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
          import.meta.dir,
        ),
      ],
    },
  },
  plugins: [
    enhancedImages(),
    tailwindcss(),
    sveltekit({
      compilerOptions: {
        // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes("node_modules") ? undefined : true,
      },
      adapter: adapter({ fallback: "404.html" }),
    }),
  ],
});
