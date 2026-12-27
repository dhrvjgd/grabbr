import { plugin } from "bun";
import { compileModule } from "svelte/compiler";

const libDir = `${import.meta.dir}/src/lib`;
const transpiler = new Bun.Transpiler({ loader: "ts" });

plugin({
  name: "svelte-runes-test-loader",
  setup(build) {
    build.onResolve({ filter: /^#lib\// }, ({ path }) => ({
      path: Bun.resolveSync(path.replace(/^#lib\//, "./"), libDir),
    }));

    build.onLoad({ filter: /\.svelte\.ts$/ }, async (args) => {
      const source = await Bun.file(args.path).text();
      const js = transpiler.transformSync(source);
      const { js: compiled } = compileModule(js, {
        filename: args.path,
        generate: "client",
      });
      return { contents: compiled.code, loader: "js" };
    });
  },
});
