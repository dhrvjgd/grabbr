import { dirname, join, resolve } from "node:path";

import { Context, Effect, Layer } from "effect";

import { BinaryNotFoundError } from "../errors.ts";
import {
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
  }
>()("grabbr/desktop/BinaryResolver") {
  static readonly makeLayerNoDeps = (config: BinaryResolverConfig): Layer.Layer<BinaryResolver> =>
    Layer.effect(
      BinaryResolver,
      Effect.sync(() => {
        const isWindows = process.platform === "win32";
        const exeName = (base: string) => (isWindows ? `${base}.exe` : base);
        const defaultFfmpegDir = config.ffmpegBinDir ?? resolveDefaultFfmpegBinDir();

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
                isExecutableFileSync(saved.ffmpegPath) &&
                isExecutableFileSync(saved.ffprobePath)
              ) {
                return baseName === "ffmpeg" ? saved.ffmpegPath : saved.ffprobePath;
              }
            }

            const onPath = findExecutable(filename) ?? findExecutable(baseName);
            const peerName = baseName === "ffmpeg" ? "ffprobe" : "ffmpeg";
            const peerOnPath = findExecutable(exeName(peerName)) ?? findExecutable(peerName);
            searched.push(`PATH:${filename}`);
            // Require both ffmpeg and ffprobe on PATH so Grabbr never mixes mismatched builds.
            if (onPath && peerOnPath) {
              return onPath;
            }

            const sharedCandidate = join(defaultFfmpegDir, filename);
            searched.push(sharedCandidate);
            if (isExecutableFileSync(sharedCandidate)) {
              return sharedCandidate;
            }

            for (const dir of bundledDirectories) {
              const candidate = join(dir, filename);
              searched.push(candidate);
              if (isExecutableFileSync(candidate)) {
                return candidate;
              }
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
