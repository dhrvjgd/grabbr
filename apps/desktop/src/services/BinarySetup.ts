import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import type { BinariesStatus, BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
import { Context, Effect, Layer, Option, Path, PubSub, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BinarySetupError } from "../errors.ts";
import { BinaryResolver } from "./BinaryResolver.ts";

const DOWNLOAD_STALL_TIMEOUT_MS = 45_000;
const CHECKSUM_TIMEOUT_MS = 15_000;

export type BinarySetupConfig = {
  readonly binDir: string;
  /** Overrides used by tests to point downloads at a local server. */
  readonly ytDlpUrl?: string;
  readonly ytDlpChecksumUrl?: string;
  readonly ffmpegUrl?: string;
  readonly ffmpegChecksumUrl?: string;
  /** Allow getStatus to accept binaries resolved via BinaryResolver (bundled or PATH). */
  readonly checkResolverFallback?: boolean;
};

export const parseSha256Sums = (content: string, targetFilename: string): string | undefined => {
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = /^([0-9a-fA-F]{64})\s+[* ]?(.+)$/.exec(line);
    if (!match) continue;
    const [, hash, file] = match;
    if (hash && file && basename(file.trim()) === targetFilename) {
      return hash.toLowerCase();
    }
  }
  return undefined;
};

export const sha256File = async (filePath: string): Promise<string> => {
  const hasher = new Bun.CryptoHasher("sha256");
  const reader = Bun.file(filePath).stream().getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    hasher.update(value);
  }
  return hasher.digest("hex");
};

const resolvePinnedYtDlpBaseUrl = async (): Promise<string> => {
  const fallback = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
  try {
    const res = await fetch("https://github.com/yt-dlp/yt-dlp/releases/latest", {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    const location = res.headers.get("location");
    const tagMatch = location?.match(/\/releases\/tag\/([^/?#]+)/);
    if (tagMatch?.[1]) {
      return `https://github.com/yt-dlp/yt-dlp/releases/download/${tagMatch[1]}`;
    }
  } catch {
    // Fall back to /releases/latest/download when HEAD redirect check fails.
  }
  return fallback;
};

type OS = "win32" | "darwin" | "linux";
type ARCH = "x64" | "arm64";

const YTDLP_FILENAMES: Record<OS, Record<ARCH, string>> = {
  win32: {
    x64: "yt-dlp.exe",
    arm64: "yt-dlp.exe",
  },
  darwin: {
    x64: "yt-dlp_macos",
    arm64: "yt-dlp_macos",
  },
  linux: {
    x64: "yt-dlp_linux",
    arm64: "yt-dlp_linux_aarch64",
  },
};

const ytDlpFilenameFor = (os: string, arch: string): string | undefined => {
  const osMap = (YTDLP_FILENAMES as Record<string, Record<string, string> | undefined>)[os];
  return osMap?.[arch];
};

const FFMPEG_CHECKSUMS_URL =
  "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/checksums.sha256";

const ffmpegArchivesFor = (
  os: string,
  arch: string,
):
  | ReadonlyArray<{
      readonly url: string;
      readonly checksumUrl?: string;
      readonly binaries: ReadonlyArray<{
        readonly name: string;
        readonly args: ReadonlyArray<string>;
      }>;
    }>
  | undefined => {
  if (arch !== "x64" && arch !== "arm64") {
    return undefined;
  }
  switch (os) {
    case "win32":
      return [
        {
          url:
            arch === "arm64"
              ? "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-winarm64-gpl.zip"
              : "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip",
          checksumUrl: FFMPEG_CHECKSUMS_URL,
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
          checksumUrl: FFMPEG_CHECKSUMS_URL,
          binaries: [
            { name: "ffmpeg", args: ["-version"] },
            { name: "ffprobe", args: ["-version"] },
          ],
        },
      ];
    case "darwin":
      // evermeet.cx publishes no checksum manifest for these endpoints
      // (and the yt-dlp FFmpeg-Builds publish no macOS artifacts), so the
      // downloaded binaries are verified only by probing `-version`.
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
    default:
      return undefined;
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
        const maybeResolver = config.checkResolverFallback
          ? yield* Effect.serviceOption(BinaryResolver)
          : Option.none();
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
          if (existsSync(ffmpegPath) && existsSync(ffprobePath)) {
            return (
              (yield* probe("ffmpeg", ffmpegPath, ["-version"])) &&
              (yield* probe("ffprobe", ffprobePath, ["-version"]))
            );
          }
          if (Option.isSome(maybeResolver)) {
            const resolved = yield* maybeResolver.value.resolveBinary("ffmpeg").pipe(Effect.option);
            const resolvedProbe = yield* maybeResolver.value
              .resolveBinary("ffprobe")
              .pipe(Effect.option);
            if (Option.isSome(resolved) && Option.isSome(resolvedProbe)) {
              return (
                (yield* probe("ffmpeg", resolved.value, ["-version"])) &&
                (yield* probe("ffprobe", resolvedProbe.value, ["-version"]))
              );
            }
          }
          return false;
        });

        const isYtDlpReady = Effect.gen(function* () {
          if (existsSync(ytDlpPath)) {
            return yield* probe("yt-dlp", ytDlpPath, ["--version"]);
          }
          if (Option.isSome(maybeResolver)) {
            const resolved = yield* maybeResolver.value.resolveBinary("yt-dlp").pipe(Effect.option);
            if (Option.isSome(resolved)) {
              return yield* probe("yt-dlp", resolved.value, ["--version"]);
            }
          }
          return false;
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
              const controller = new AbortController();
              let stallTimer: ReturnType<typeof setTimeout> | undefined;
              const resetStallTimer = () => {
                if (stallTimer) clearTimeout(stallTimer);
                stallTimer = setTimeout(() => {
                  controller.abort(new Error(`Download stalled while fetching ${url}`));
                }, DOWNLOAD_STALL_TIMEOUT_MS);
              };

              resetStallTimer();
              try {
                const response = await fetch(url, { signal: controller.signal });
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
                    resetStallTimer();
                    const { done, value } = await reader.read();
                    if (done) break;
                    writer.write(value);
                    downloadedBytes += value.byteLength;
                    const now = Date.now();
                    if (
                      downloadedBytes - lastEmittedBytes >= 131_072 ||
                      now - lastEmittedAt >= 100
                    ) {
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
              } finally {
                if (stallTimer) clearTimeout(stallTimer);
              }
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

        const verifyChecksum = Effect.fn("BinarySetup.verifyChecksum")(function* (
          binary: string,
          filePath: string,
          checksumUrl: string,
          targetFilename: string,
          strict: boolean,
        ) {
          const checksumText = yield* Effect.tryPromise({
            try: async () => {
              const res = await fetch(checksumUrl, {
                signal: AbortSignal.timeout(CHECKSUM_TIMEOUT_MS),
              });
              if (!res.ok) {
                throw new Error(`HTTP ${res.status} fetching ${checksumUrl}`);
              }
              return await res.text();
            },
            catch: (cause) => fail(binary, `Failed to fetch checksum from ${checksumUrl}`, cause),
          }).pipe(
            Effect.catch((err) =>
              strict
                ? Effect.fail(err)
                : Effect.logWarning(`Skipping checksum verification for ${binary}`, err).pipe(
                    Effect.as(null as string | null),
                  ),
            ),
          );

          if (!checksumText) return;

          const expected = parseSha256Sums(checksumText, targetFilename);
          if (!expected) {
            if (strict) {
              return yield* fail(binary, `Checksum entry missing for ${targetFilename}`);
            }
            yield* Effect.logWarning(`Checksum entry missing for ${targetFilename}`);
            return;
          }

          const actual = yield* Effect.tryPromise({
            try: () => sha256File(filePath),
            catch: (cause) => fail(binary, `Failed computing SHA-256 for ${targetFilename}`, cause),
          });
          if (actual !== expected) {
            return yield* fail(
              binary,
              `SHA-256 checksum mismatch for ${targetFilename} (expected ${expected}, got ${actual})`,
            );
          }
        });

        const setupYtDlpOnce = Effect.gen(function* () {
          yield* ensureBinDir("yt-dlp");
          const filename = ytDlpFilenameFor(process.platform, process.arch);
          if (!config.ytDlpUrl && !filename) {
            return yield* fail(
              "yt-dlp",
              `Unsupported platform for yt-dlp: ${process.platform}/${process.arch}`,
            );
          }

          let url = config.ytDlpUrl;
          let checksumUrl = config.ytDlpChecksumUrl;
          let checksumTarget = url ? basename(new URL(url).pathname) : (filename ?? "yt-dlp");

          if (!url && filename) {
            const baseUrl = yield* Effect.promise(resolvePinnedYtDlpBaseUrl);
            url = `${baseUrl}/${filename}`;
            checksumUrl = checksumUrl ?? `${baseUrl}/SHA2-256SUMS`;
            checksumTarget = filename;
          }

          const staging = path.join(binDir, `yt-dlp.staging${isWindows ? ".exe" : ""}`);

          yield* Effect.ensuring(
            Effect.gen(function* () {
              const { downloadedBytes, totalBytes } = yield* downloadTo(
                "yt-dlp",
                url!,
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
              if (checksumUrl) {
                yield* verifyChecksum("yt-dlp", staging, checksumUrl, checksumTarget, true);
              }
              yield* makeExecutable(staging, "yt-dlp");
              const ready = yield* probe("yt-dlp", staging, ["--version"]);
              if (!ready) {
                return yield* fail("yt-dlp", "Downloaded yt-dlp did not run (--version failed)");
              }
              yield* Effect.tryPromise({
                try: () => rename(staging, ytDlpPath),
                catch: (cause) => fail("yt-dlp", `Failed to install yt-dlp to ${ytDlpPath}`, cause),
              });
            }),
            Effect.promise(() => rm(staging, { force: true }).catch(() => undefined)),
          );
        });

        const extractArchive = (archive: string, extractDir: string, isZip: boolean, os: OS) => {
          // macOS ships `unzip` (no `7z` by default); Windows 10+ and Linux ship `tar` (`bsdtar` handles `.zip` on Windows).
          if (isZip && (os === "darwin" || (os === "linux" && Bun.which("unzip")))) {
            return ChildProcess.make("unzip", ["-o", "-q", archive, "-d", extractDir]);
          }
          return ChildProcess.make("tar", ["-xf", archive, "-C", extractDir]);
        };

        const installArchiveBinaries = Effect.fn("BinarySetup.installArchiveBinaries")(function* (
          url: string,
          checksumUrl: string | undefined,
          strictChecksum: boolean,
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
              if (checksumUrl) {
                yield* verifyChecksum(
                  "ffmpeg",
                  archive,
                  checksumUrl,
                  basename(new URL(url).pathname),
                  strictChecksum,
                );
              }
              onDownloadComplete?.();

              const cmd = extractArchive(archive, extractDir, isZip, os);
              const { exitCode, stderr } = yield* Effect.scoped(
                Effect.gen(function* () {
                  const handle = yield* spawner.spawn(cmd);
                  const [errOut, code] = yield* Effect.all(
                    [handle.stderr.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
                    { concurrency: "unbounded" },
                  );
                  return { exitCode: code, stderr: errOut.trim() };
                }),
              ).pipe(
                Effect.catch((cause) =>
                  Effect.fail(fail("ffmpeg", `Extraction failed for ${archive}`, cause)),
                ),
              );
              if (exitCode !== ChildProcessSpawner.ExitCode(0)) {
                return yield* fail(
                  "ffmpeg",
                  stderr
                    ? `Extractor exited with code ${exitCode}: ${stderr}`
                    : `Extractor exited with code ${exitCode}`,
                );
              }

              yield* Effect.forEach(
                binaries,
                Effect.fnUntraced(function* ({ name, args }) {
                  const base = name.startsWith("ffprobe") ? "ffprobe" : "ffmpeg";
                  const dest = base === "ffprobe" ? ffprobePath : ffmpegPath;
                  const staging = path.join(binDir, `${base}.staging${isWindows ? ".exe" : ""}`);
                  const src = yield* Effect.tryPromise({
                    try: () => findFile(extractDir, name),
                    catch: (cause) => fail("ffmpeg", `Failed searching ${name} in archive`, cause),
                  });
                  if (!src) {
                    return yield* fail("ffmpeg", `${name} not found in archive`);
                  }
                  yield* Effect.ensuring(
                    Effect.gen(function* () {
                      yield* Effect.tryPromise({
                        try: () => copyFile(src, staging),
                        catch: (cause) =>
                          fail("ffmpeg", `Failed staging ${name} to ${staging}`, cause),
                      });
                      yield* makeExecutable(staging, "ffmpeg");
                      const ready = yield* probe("ffmpeg", staging, args);
                      if (!ready) {
                        return yield* fail(
                          "ffmpeg",
                          `Installed ${name} did not run (${args[0]} failed)`,
                        );
                      }
                      yield* Effect.tryPromise({
                        try: () => rename(staging, dest),
                        catch: (cause) =>
                          fail("ffmpeg", `Failed installing ${name} to ${dest}`, cause),
                      });
                    }),
                    Effect.promise(() => rm(staging, { force: true }).catch(() => undefined)),
                  );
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
          const archives = config.ffmpegUrl
            ? [
                {
                  url: config.ffmpegUrl,
                  checksumUrl: config.ffmpegChecksumUrl,
                  binaries: [
                    { name: exeName("ffmpeg"), args: ["-version"] },
                    { name: exeName("ffprobe"), args: ["-version"] },
                  ],
                },
              ]
            : ffmpegArchivesFor(process.platform, process.arch);

          if (!archives) {
            return yield* fail(
              "ffmpeg",
              `Unsupported platform for FFmpeg: ${process.platform}/${process.arch}`,
            );
          }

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
            ({ url, checksumUrl, binaries }, index) =>
              installArchiveBinaries(
                url,
                checksumUrl,
                Boolean(checksumUrl),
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
    Effect.promise(async () => {
      const { paths: electrobunPaths } = await import("electrobun/main/utils");
      return BinarySetup.makeLayer({
        binDir: join(electrobunPaths.userData, "bin"),
        checkResolverFallback: true,
      });
    }),
  );
}
