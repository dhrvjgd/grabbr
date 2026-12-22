import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { plugin } from "bun";
import { compileModule } from "svelte/compiler";

const libDir = resolve(import.meta.dir, "src/lib");
const transpiler = new Bun.Transpiler({ loader: "ts" });

const resolveLibPath = (specifier: string): string | null => {
  const rel = specifier.slice("#lib/".length);
  const candidates = [
    resolve(libDir, rel),
    resolve(libDir, `${rel}.ts`),
    resolve(libDir, `${rel}.svelte.ts`),
    resolve(libDir, `${rel}.js`),
    resolve(libDir, rel, "index.ts"),
    resolve(libDir, rel, "index.js"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
};

plugin({
  name: "svelte-runes-test-loader",
  setup(build) {
    build.onResolve({ filter: /^#lib\// }, (args) => {
      const resolved = resolveLibPath(args.path);
      return resolved ? { path: resolved } : undefined;
    });

    build.onLoad({ filter: /\.svelte\.ts$/ }, async (args) => {
      const source = await readFile(args.path, "utf8");
      const js = transpiler.transformSync(source);
      const { js: compiled } = compileModule(js, {
        filename: args.path,
        generate: "client",
      });
      return { contents: compiled.code, loader: "js" };
    });
  },
});
