import { dirname, join, resolve } from "node:path";

import { Context, Effect, Layer } from "effect";

import { BinaryNotFoundError } from "../errors.ts";
import {
  findSystemFfmpegPair,
  isExecutableFileSync,
  readSavedToolchainConfigSync,
  resolveDefaultFfmpegBinDir,
} from "../lib/ffmpeg-toolchain.ts";
import { findExecutable } from "../lib/which.ts";

export type BinaryPaths = {
  readonly ytDlp: string;
  readonly ffmpeg: string;
  readonly ffprobe: string;
};

export type BinaryResolverConfig = {
  readonly userDataDir: string;
  readonly resourcesDir?: string;
  readonly ffmpegBinDir?: string;
};

export class BinaryResolver extends Context.Service<
  BinaryResolver,
  {
    readonly paths: Effect.Effect<BinaryPaths, BinaryNotFoundError>;
    readonly resolveBinary: (name: string) => Effect.Effect<string, BinaryNotFoundError>;
    readonly recordFfmpegProbe?: (ffmpeg: string, works: boolean) => void;
  }
>()("grabbr/desktop/BinaryResolver") {
  static readonly makeLayerNoDeps = (config: BinaryResolverConfig): Layer.Layer<BinaryResolver> =>
    Layer.effect(
      BinaryResolver,
      Effect.sync(() => {
        const isWindows = process.platform === "win32";
        const exeName = (base: string) => (isWindows ? `${base}.exe` : base);
        const defaultFfmpegDir = config.ffmpegBinDir ?? resolveDefaultFfmpegBinDir();
        // Executable permissions alone don't mean both tools can start. Keep
        // failed probes local to this session so setup can retry the saved paths.
        const failedPairs = new Set<string>();
        const recordFfmpegProbe = (ffmpeg: string, works: boolean) => {
          if (works) failedPairs.delete(ffmpeg);
          else failedPairs.add(ffmpeg);
        };

        // Deliberately no `process.cwd()/bin` candidate so the launch directory
        // can never shadow trusted binary locations.
        const bundledDirectories = [
          ...(config.resourcesDir
            ? [
                join(config.resourcesDir, "app.asar.unpacked", "bin"),
                join(config.resourcesDir, "bin"),
              ]
            : []),
          resolve(dirname(process.execPath), "bin"),
        ];

        const ytDlpDirectories = [join(config.userDataDir, "bin"), ...bundledDirectories];

        const resolveBinary = Effect.fn("BinaryResolver.resolveBinary")(function* (
          baseName: string,
        ) {
          const filename = exeName(baseName);
          const searched: string[] = [];

          if (baseName === "ffmpeg" || baseName === "ffprobe") {
            const saved = readSavedToolchainConfigSync(config.userDataDir);
            if (saved) {
              searched.push(saved.ffmpegPath, saved.ffprobePath);
              if (
                !failedPairs.has(saved.ffmpegPath) &&
                isExecutableFileSync(saved.ffmpegPath) &&
                isExecutableFileSync(saved.ffprobePath)
              ) {
                return baseName === "ffmpeg" ? saved.ffmpegPath : saved.ffprobePath;
              }
            }

            const system = findSystemFfmpegPair(failedPairs);
            searched.push(`PATH:${filename}`);
            if (system) return system[baseName];

            const peer = exeName(baseName === "ffmpeg" ? "ffprobe" : "ffmpeg");
            for (const dir of [defaultFfmpegDir, ...bundledDirectories]) {
              const candidate = join(dir, filename);
              searched.push(candidate);
              if (failedPairs.has(join(dir, exeName("ffmpeg")))) continue;
              if (isExecutableFileSync(candidate) && isExecutableFileSync(join(dir, peer)))
                return candidate;
            }

            return yield* new BinaryNotFoundError({
              binary: filename,
              searchedPaths: searched,
            });
          }

          for (const dir of ytDlpDirectories) {
            const candidate = join(dir, filename);
            searched.push(candidate);
            if (isExecutableFileSync(candidate)) {
              return candidate;
            }
          }

          const onPath = findExecutable(filename) ?? findExecutable(baseName);
          if (onPath) {
            return onPath;
          }

          searched.push(`PATH:${filename}`);
          return yield* new BinaryNotFoundError({
            binary: filename,
            searchedPaths: searched,
          });
        });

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
          recordFfmpegProbe,
        });
      }),
    );

  static readonly layerNoDeps: Layer.Layer<BinaryResolver> = Layer.unwrap(
    Effect.promise(async () => {
      const { app } = await import("electron");
      return BinaryResolver.makeLayerNoDeps({
        userDataDir: app.getPath("userData"),
        resourcesDir: process.resourcesPath,
      });
    }),
  );

  static readonly layer = BinaryResolver.layerNoDeps;
}
