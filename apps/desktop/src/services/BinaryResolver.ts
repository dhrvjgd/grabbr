import { accessSync, constants, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { Context, Effect, Layer, Path } from "effect";

import { BinaryNotFoundError } from "../errors.ts";

export type BinaryPaths = {
  readonly ytDlp: string;
  readonly ffmpeg: string;
  readonly ffprobe: string;
};

export type BinaryResolverConfig = {
  readonly userDataDir: string;
  readonly resourcesDir?: string;
};

export class BinaryResolver extends Context.Service<
  BinaryResolver,
  {
    readonly paths: Effect.Effect<BinaryPaths, BinaryNotFoundError>;
    readonly resolveBinary: (name: string) => Effect.Effect<string, BinaryNotFoundError>;
  }
>()("grabbr/desktop/BinaryResolver") {
  static readonly makeLayerNoDeps = (
    config: BinaryResolverConfig,
  ): Layer.Layer<BinaryResolver, never, Path.Path> =>
    Layer.effect(
      BinaryResolver,
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const isWindows = process.platform === "win32";
        const exeName = (base: string) => (isWindows ? `${base}.exe` : base);

        // NOTE: deliberately no `process.cwd()/bin` candidate — the process
        // working directory is arbitrary (depends on how the app was
        // launched) and must never shadow trusted binary locations.
        const candidateDirectories = [
          // Binaries installed by the first-run setup flow live here.
          path.join(config.userDataDir, "bin"),
          ...(config.resourcesDir
            ? [
                path.join(config.resourcesDir, "app", "bin"),
                path.join(config.resourcesDir, "app.asar.unpacked", "bin"),
              ]
            : []),
          resolve(import.meta.dir, "../../bin"),
          resolve(dirname(process.execPath), "bin"),
        ];

        const isUsableBinary = (candidate: string): boolean => {
          if (!existsSync(candidate)) return false;
          if (isWindows) return true;
          try {
            accessSync(candidate, constants.X_OK);
            return true;
          } catch {
            return false;
          }
        };

        const resolveBinary = Effect.fn("BinaryResolver.resolveBinary")(function* (
          baseName: string,
        ) {
          const filename = exeName(baseName);
          const searched: string[] = [];

          for (const dir of candidateDirectories) {
            const candidate = path.join(dir, filename);
            searched.push(candidate);
            if (isUsableBinary(candidate)) {
              return candidate;
            }
          }

          const onPath = Bun.which(filename) ?? Bun.which(baseName);
          if (onPath) {
            return onPath;
          }

          searched.push(`PATH:${filename}`);
          return yield* new BinaryNotFoundError({
            binary: filename,
            searchedPaths: searched,
          });
        });

        // Resolve lazily on each use: binaries may not exist yet on first
        // run (the setup dialog installs them), so layer construction must
        // not fail when they are missing.
        const paths = Effect.fn("BinaryResolver.paths")(function* () {
          const resolvedPaths = yield* Effect.all({
            ytDlp: resolveBinary("yt-dlp"),
            ffmpeg: resolveBinary("ffmpeg"),
            ffprobe: resolveBinary("ffprobe"),
          });

          yield* Effect.logInfo("Resolved media binaries", resolvedPaths);
          return resolvedPaths;
        })();

        return BinaryResolver.of({
          paths,
          resolveBinary,
        });
      }),
    );

  static readonly layerNoDeps: Layer.Layer<BinaryResolver, never, Path.Path> = Layer.unwrap(
    Effect.promise(async () => {
      const [{ RESOURCES_FOLDER }, { paths }] = await Promise.all([
        import("electrobun/main/paths"),
        import("electrobun/main/utils"),
      ]);
      return BinaryResolver.makeLayerNoDeps({
        userDataDir: paths.userData,
        resourcesDir: RESOURCES_FOLDER,
      });
    }),
  );

  static readonly layer = BinaryResolver.layerNoDeps.pipe(Layer.provide(Path.layer));
}
