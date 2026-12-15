import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BinariesStatus, BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
import { Context, Effect, Layer, Path, PubSub, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { paths as electrobunPaths } from "electrobun/main/utils";

import { BinarySetupError } from "../errors.ts";

export type BinarySetupConfig = {
  readonly binDir: string;
  /** Overrides used by tests to point downloads at a local server. */
  readonly ytDlpUrl?: string;
  readonly ffmpegUrl?: string;
};

type OS = "win32" | "darwin" | "linux";
type ARCH = "x64" | "arm64";

const ytDlpUrlFor = (os: OS, arch: ARCH): string =>
  ({
    win32: {
      x64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
      arm64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
    },
    darwin: {
      x64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos",
      arm64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos",
    },
    linux: {
      x64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux",
      arm64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64",
    },
  })[os][arch];

const ffmpegArchivesFor = (
  os: OS,
  arch: ARCH,
): ReadonlyArray<{
  readonly url: string;
  readonly binaries: ReadonlyArray<{ readonly name: string; readonly args: ReadonlyArray<string> }>;
}> => {
  switch (os) {
    case "win32":
      return [
        {
          url:
            arch === "arm64"
              ? "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-winarm64-gpl.zip"
              : "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip",
          binaries: [
            { name: "ffmpeg.exe", args: ["-version"] },
            { name: "ffprobe.exe", args: ["-version"] },
          ],
        },
      ];
    case "linux":
      return [
        {
          url:
            arch === "arm64"
              ? "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linuxarm64-gpl.tar.xz"
              : "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz",
          binaries: [
            { name: "ffmpeg", args: ["-version"] },
            { name: "ffprobe", args: ["-version"] },
          ],
        },
      ];
    case "darwin":
      return [
        {
          url: "https://evermeet.cx/ffmpeg/getrelease/zip",
          binaries: [{ name: "ffmpeg", args: ["-version"] }],
        },
        {
          url: "https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip",
          binaries: [{ name: "ffprobe", args: ["-version"] }],
        },
      ];
  }
};

const exeName = (base: string): string => (process.platform === "win32" ? `${base}.exe` : base);

const findFile = async (dir: string, name: string): Promise<string | null> => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = await findFile(full, name);
      if (hit) return hit;
    } else if (entry.name === name) {
      return full;
    }
  }
  return null;
};

export class BinarySetup extends Context.Service<
  BinarySetup,
  {
    readonly getStatus: Effect.Effect<BinariesStatus>;
    readonly setupFfmpeg: Effect.Effect<void, BinarySetupError>;
    readonly setupYtDlp: Effect.Effect<void, BinarySetupError>;
    readonly subscribeProgress: Stream.Stream<BinarySetupProgressPayload>;
  }
>()("grabbr/desktop/BinarySetup") {
  static readonly makeLayer = (
    config: BinarySetupConfig,
  ): Layer.Layer<BinarySetup, never, ChildProcessSpawner.ChildProcessSpawner | Path.Path> =>
    Layer.effect(
      BinarySetup,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const path = yield* Path.Path;
        const ffmpegSemaphore = yield* Semaphore.make(1);
        const ytDlpSemaphore = yield* Semaphore.make(1);
        const progressPubSub = yield* PubSub.bounded<BinarySetupProgressPayload>({
          capacity: 256,
          replay: 0,
        });
        yield* Effect.addFinalizer(() => PubSub.shutdown(progressPubSub));

        const isWindows = process.platform === "win32";
        const { binDir } = config;

        const ffmpegPath = path.join(binDir, exeName("ffmpeg"));
        const ffprobePath = path.join(binDir, exeName("ffprobe"));
        const ytDlpPath = path.join(binDir, exeName("yt-dlp"));

        const emitProgress = (payload: BinarySetupProgressPayload): void => {
          Effect.runSync(PubSub.publish(progressPubSub, payload).pipe(Effect.ignore));
        };

        const fail = (binary: string, message: string, cause?: unknown) =>
          new BinarySetupError({
            binary,
            message,
            cause: cause instanceof Error ? cause : undefined,
          });

        const probe = Effect.fn("BinarySetup.probe")(function* (
          binary: string,
          file: string,
          args: ReadonlyArray<string>,
        ) {
          const code = yield* Effect.scoped(
            spawner
              .exitCode(ChildProcess.make(file, args, { windowsHide: true }))
              .pipe(
                Effect.timeoutOrElse({ duration: "5 seconds", orElse: () => Effect.succeed(-1) }),
              ),
          ).pipe(Effect.catch(() => Effect.succeed(-1)));
          if (code !== ChildProcessSpawner.ExitCode(0)) {
            yield* Effect.logWarning(`Binary probe failed for ${binary}`, { file, code });
            return false;
          }
          return true;
        });

        const isFfmpegReady = Effect.gen(function* () {
          if (!existsSync(ffmpegPath) || !existsSync(ffprobePath)) return false;
          return yield* probe("ffmpeg", ffmpegPath, ["-version"]);
        });

        const isYtDlpReady = Effect.gen(function* () {
          if (!existsSync(ytDlpPath)) return false;
          return yield* probe("yt-dlp", ytDlpPath, ["--version"]);
        });

        const getStatus = Effect.gen(function* () {
          const [ffmpeg, ytDlp] = yield* Effect.all([isFfmpegReady, isYtDlpReady], {
            concurrency: "unbounded",
          });
          const status = { ffmpeg, ytDlp };
          yield* Effect.logInfo("Binaries status", status);
          return status;
        }).pipe(Effect.catch(() => Effect.succeed({ ffmpeg: false, ytDlp: false })));

        const downloadTo = Effect.fn("BinarySetup.downloadTo")(function* (
          binary: string,
          url: string,
          dest: string,
          onProgress?: (downloadedBytes: number, totalBytes?: number) => void,
        ) {
          yield* Effect.logInfo(`Downloading ${binary} from ${url}`);
          return yield* Effect.tryPromise({
            try: async () => {
              const response = await fetch(url);
              if (!response.ok) {
                throw new Error(`HTTP ${response.status} downloading ${url}`);
              }

              const contentLengthRaw = response.headers.get("content-length");
              const parsedLength = contentLengthRaw ? Number(contentLengthRaw) : NaN;
              const totalBytes =
                Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : undefined;

              onProgress?.(0, totalBytes);

              if (!response.body) {
                const bytes = await response.bytes();
                await Bun.write(dest, bytes);
                const resolvedTotal = totalBytes ?? bytes.byteLength;
                onProgress?.(bytes.byteLength, resolvedTotal);
                return { downloadedBytes: bytes.byteLength, totalBytes: resolvedTotal };
              }

              const reader = response.body.getReader();
              const writer = Bun.file(dest).writer();
              let downloadedBytes = 0;
              let lastEmittedBytes = 0;
              let lastEmittedAt = Date.now();

              try {
                while (true) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  writer.write(value);
                  downloadedBytes += value.byteLength;
                  const now = Date.now();
                  if (downloadedBytes - lastEmittedBytes >= 131_072 || now - lastEmittedAt >= 100) {
                    lastEmittedBytes = downloadedBytes;
                    lastEmittedAt = now;
                    onProgress?.(downloadedBytes, totalBytes);
                  }
                }
                await writer.flush();
                await writer.end();
              } catch (err) {
                await Promise.resolve(writer.end()).catch(() => undefined);
                throw err;
              }

              onProgress?.(downloadedBytes, totalBytes);
              return { downloadedBytes, totalBytes };
            },
            catch: (cause) => fail(binary, `Failed to download ${url}`, cause),
          });
        });

        const makeExecutable = (file: string, binary: string) =>
          isWindows
            ? Effect.void
            : Effect.tryPromise({
                try: () => chmod(file, 0o755),
                catch: (cause) => fail(binary, `Failed to make ${file} executable`, cause),
              });

        const ensureBinDir = (binary: string) =>
          Effect.tryPromise({
            try: () => mkdir(binDir, { recursive: true }),
            catch: (cause) => fail(binary, `Failed to create ${binDir}`, cause),
          });

        const setupYtDlpOnce = Effect.gen(function* () {
          yield* ensureBinDir("yt-dlp");
          const os = process.platform as OS;
          const url = config.ytDlpUrl ?? ytDlpUrlFor(os, process.arch as ARCH);
          const staging = path.join(binDir, `${exeName("yt-dlp")}.download`);

          yield* Effect.ensuring(
            Effect.gen(function* () {
              const { downloadedBytes, totalBytes } = yield* downloadTo(
                "yt-dlp",
                url,
                staging,
                (loaded, total) => {
                  emitProgress({
                    binary: "yt-dlp",
                    phase: "downloading",
                    downloadedBytes: loaded,
                    totalBytes: total,
                  });
                },
              );
              emitProgress({
                binary: "yt-dlp",
                phase: "installing",
                downloadedBytes,
                totalBytes,
              });
              yield* makeExecutable(staging, "yt-dlp");
              yield* Effect.tryPromise({
                try: () => rename(staging, ytDlpPath),
                catch: (cause) => fail("yt-dlp", `Failed to install yt-dlp to ${ytDlpPath}`, cause),
              });
              const ready = yield* probe("yt-dlp", ytDlpPath, ["--version"]);
              if (!ready) {
                return yield* fail("yt-dlp", "Downloaded yt-dlp did not run (--version failed)");
              }
            }),
            Effect.promise(() => rm(staging, { force: true }).catch(() => undefined)),
          );
        });

        const extractArchive = (archive: string, extractDir: string, isZip: boolean, os: OS) => {
          // macOS ships `unzip` (no `7z` by default); Windows 10+ and Linux ship `tar` (`bsdtar` handles `.zip` on Windows).
          if (isZip && (os === "darwin" || os === "linux")) {
            return ChildProcess.make("unzip", ["-o", "-q", archive, "-d", extractDir]);
          }
          return ChildProcess.make("tar", ["-xf", archive, "-C", extractDir]);
        };

        const installArchiveBinaries = Effect.fn("BinarySetup.installArchiveBinaries")(function* (
          url: string,
          binaries: ReadonlyArray<{ readonly name: string; readonly args: ReadonlyArray<string> }>,
          os: OS,
          onDownloadProgress?: (downloadedBytes: number, totalBytes?: number) => void,
          onDownloadComplete?: () => void,
        ) {
          const isZip = url.endsWith(".zip") || url.includes("/zip");
          const suffix = isZip ? "zip" : url.endsWith(".tar.xz") ? "tar.xz" : "tar";
          const unique = crypto.randomUUID();
          const archive = path.join(tmpdir(), `grabbr-ffmpeg-${unique}.${suffix}`);
          const extractDir = path.join(tmpdir(), `grabbr-ffmpeg-extract-${unique}`);

          yield* Effect.ensuring(
            Effect.gen(function* () {
              yield* Effect.tryPromise({
                try: () => mkdir(extractDir, { recursive: true }),
                catch: (cause) => fail("ffmpeg", `Failed to create ${extractDir}`, cause),
              });
              yield* downloadTo("ffmpeg", url, archive, onDownloadProgress);
              onDownloadComplete?.();

              const cmd = extractArchive(archive, extractDir, isZip, os);
              const exitCode = yield* Effect.scoped(spawner.exitCode(cmd)).pipe(
                Effect.catch((cause) =>
                  Effect.fail(fail("ffmpeg", `Extraction failed for ${archive}`, cause)),
                ),
              );
              if (exitCode !== ChildProcessSpawner.ExitCode(0)) {
                return yield* fail("ffmpeg", `Extractor exited with code ${exitCode}`);
              }

              yield* Effect.forEach(
                binaries,
                Effect.fnUntraced(function* ({ name, args }) {
                  const dest = name.startsWith("ffprobe") ? ffprobePath : ffmpegPath;
                  const src = yield* Effect.tryPromise({
                    try: () => findFile(extractDir, name),
                    catch: (cause) => fail("ffmpeg", `Failed searching ${name} in archive`, cause),
                  });
                  if (!src) {
                    return yield* fail("ffmpeg", `${name} not found in archive`);
                  }
                  yield* Effect.tryPromise({
                    try: () => copyFile(src, dest),
                    catch: (cause) => fail("ffmpeg", `Failed copying ${name} to ${dest}`, cause),
                  });
                  yield* makeExecutable(dest, "ffmpeg");
                  const ready = yield* probe("ffmpeg", dest, args);
                  if (!ready) {
                    return yield* fail(
                      "ffmpeg",
                      `Installed ${name} did not run (${args[0]} failed)`,
                    );
                  }
                }),
                { concurrency: "unbounded" },
              );
            }),
            Effect.promise(() =>
              Promise.all([
                rm(archive, { force: true }),
                rm(extractDir, { recursive: true, force: true }),
              ]).catch(() => undefined),
            ),
          );
        });

        const setupFfmpegOnce = Effect.gen(function* () {
          yield* ensureBinDir("ffmpeg");
          const os = process.platform as OS;
          const arch = process.arch as ARCH;
          const archives = config.ffmpegUrl
            ? [
                {
                  url: config.ffmpegUrl,
                  binaries: [
                    { name: exeName("ffmpeg"), args: ["-version"] },
                    { name: exeName("ffprobe"), args: ["-version"] },
                  ],
                },
              ]
            : ffmpegArchivesFor(os, arch);

          const archiveStats = archives.map(() => ({
            downloaded: 0,
            total: undefined as number | undefined,
            known: false,
          }));
          let remainingDownloads = archives.length;

          const aggregateTotals = () => {
            const downloaded = archiveStats.reduce((sum, entry) => sum + entry.downloaded, 0);
            const allKnown = archiveStats.every((entry) => entry.known);
            const allHaveTotals =
              allKnown && archiveStats.every((entry) => entry.total !== undefined);
            const total = allHaveTotals
              ? archiveStats.reduce((sum, entry) => sum + (entry.total ?? 0), 0)
              : undefined;
            return { downloaded, total };
          };

          yield* Effect.forEach(
            archives,
            ({ url, binaries }, index) =>
              installArchiveBinaries(
                url,
                binaries,
                os,
                (loaded, total) => {
                  const stat = archiveStats[index]!;
                  stat.downloaded = loaded;
                  stat.total = total;
                  stat.known = true;
                  const agg = aggregateTotals();
                  emitProgress({
                    binary: "ffmpeg",
                    phase: "downloading",
                    downloadedBytes: agg.downloaded,
                    totalBytes: agg.total,
                  });
                },
                () => {
                  remainingDownloads -= 1;
                  if (remainingDownloads === 0) {
                    const agg = aggregateTotals();
                    emitProgress({
                      binary: "ffmpeg",
                      phase: "installing",
                      downloadedBytes: agg.downloaded,
                      totalBytes: agg.total,
                    });
                  }
                },
              ),
            { concurrency: "unbounded" },
          );
        });

        const setupFfmpeg = ffmpegSemaphore.withPermit(setupFfmpegOnce);
        const setupYtDlp = ytDlpSemaphore.withPermit(setupYtDlpOnce);
        const subscribeProgress = Stream.fromPubSub(progressPubSub);

        return BinarySetup.of({ getStatus, setupFfmpeg, setupYtDlp, subscribeProgress });
      }),
    );

  static readonly layer: Layer.Layer<
    BinarySetup,
    never,
    ChildProcessSpawner.ChildProcessSpawner | Path.Path
  > = Layer.unwrap(
    Effect.sync(() => BinarySetup.makeLayer({ binDir: join(electrobunPaths.userData, "bin") })),
  );
}
