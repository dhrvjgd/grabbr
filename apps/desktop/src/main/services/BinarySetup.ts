import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import type { BinariesStatus, BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
import {
  formatMinFfmpegVersion,
  isFfmpegVersionSatisfied,
  isYtDlpVersionSatisfied,
  MIN_BINARY_VERSIONS,
  type MinBinaryVersions,
  parseFfmpegVersion,
  parseYtDlpVersion,
} from "@grabbr/shared/binaries";
import { Context, Effect, Layer, Option, PubSub, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BinarySetupError } from "../errors.ts";
import {
  cleanupLegacyFfmpegBinDir,
  clearSavedToolchainConfig,
  normalizeNativePath,
  readSavedToolchainConfigSync,
  resolveDefaultFfmpegBinDir,
  resolveFfmpegSelection,
  resolveInstallTargetDir,
  saveToolchainConfig,
} from "../lib/ffmpeg-toolchain.ts";
import { findExecutable } from "../lib/which.ts";
import { BinaryResolver } from "./BinaryResolver.ts";

const DOWNLOAD_STALL_TIMEOUT_MS = 45_000;
const CHECKSUM_TIMEOUT_MS = 15_000;

export type BinarySetupConfig = {
  /** Grabbr's app-local bin dir (`userData/bin`) used for yt-dlp and legacy FFmpeg cleanup. */
  readonly binDir: string;
  /** Grabbr's `userData` directory where `toolchain.json` is stored (defaults to `dirname(binDir)`). */
  readonly userDataDir?: string;
  /** Default shared FFmpeg binary dir (defaults to `~/.local/bin` or `%LOCALAPPDATA%\\ffmpeg\\bin`). */
  readonly ffmpegBinDir?: string;
  /** Overrides used by tests to point downloads at a local server. */
  readonly ytDlpUrl?: string;
  readonly ytDlpChecksumUrl?: string;
  readonly ffmpegUrl?: string;
  readonly ffmpegChecksumUrl?: string;
  /** Allow getStatus to accept binaries resolved via BinaryResolver (bundled or PATH). */
  readonly checkResolverFallback?: boolean;
  /** Minimum version overrides (used by tests); defaults to MIN_BINARY_VERSIONS. */
  readonly minVersions?: MinBinaryVersions;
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
  const hasher = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hasher.update(chunk);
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
    readonly getFfmpegVersion: Effect.Effect<string, BinarySetupError>;
    readonly setupFfmpeg: (options?: {
      readonly targetDir?: string;
    }) => Effect.Effect<void, BinarySetupError>;
    readonly setupYtDlp: Effect.Effect<void, BinarySetupError>;
    readonly useExistingFfmpeg: (
      selectedPath: string,
    ) => Effect.Effect<BinariesStatus, BinarySetupError>;
    readonly cleanupLegacyFfmpeg: Effect.Effect<void>;
    readonly removeDownloadedBinaries: Effect.Effect<BinariesStatus, BinarySetupError>;
    readonly subscribeProgress: Stream.Stream<BinarySetupProgressPayload>;
  }
>()("grabbr/desktop/BinarySetup") {
  static readonly makeLayer = (
    config: BinarySetupConfig,
  ): Layer.Layer<BinarySetup, never, ChildProcessSpawner.ChildProcessSpawner> =>
    Layer.effect(
      BinarySetup,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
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
        const userDataDir = config.userDataDir ?? dirname(binDir);
        const defaultFfmpegBinDir = config.ffmpegBinDir ?? resolveDefaultFfmpegBinDir();

        const defaultFfmpegPath = join(defaultFfmpegBinDir, exeName("ffmpeg"));
        const defaultFfprobePath = join(defaultFfmpegBinDir, exeName("ffprobe"));
        const ytDlpPath = join(binDir, exeName("yt-dlp"));

        const emitProgress = (payload: BinarySetupProgressPayload): void => {
          Effect.runSync(PubSub.publish(progressPubSub, payload).pipe(Effect.ignore));
        };

        const fail = (binary: string, message: string, cause?: unknown) =>
          new BinarySetupError({
            binary,
            message,
            cause: cause instanceof Error ? cause : undefined,
          });

        const minVersions = config.minVersions ?? MIN_BINARY_VERSIONS;
        const ffmpegMinLabel = formatMinFfmpegVersion(minVersions.ffmpeg);
        const ytDlpMinLabel = minVersions.ytDlp ?? undefined;

        const probeWithOutput = Effect.fn("BinarySetup.probeWithOutput")(function* (
          binary: string,
          file: string,
          args: ReadonlyArray<string>,
        ) {
          const result = yield* Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(
                ChildProcess.make(file, args, { windowsHide: true }),
              );
              const [stdout, exitCode] = yield* Effect.all(
                [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
                { concurrency: "unbounded" },
              );
              return { ok: exitCode === ChildProcessSpawner.ExitCode(0), stdout: stdout.trim() };
            }),
          ).pipe(
            Effect.timeoutOrElse({
              duration: "5 seconds",
              orElse: () => Effect.succeed({ ok: false, stdout: "" }),
            }),
            Effect.catch(() => Effect.succeed({ ok: false, stdout: "" })),
          );
          if (!result.ok) {
            yield* Effect.logWarning(`Binary probe failed for ${binary}`, { file });
          }
          return result;
        });

        const probe = Effect.fn("BinarySetup.probe")(function* (
          binary: string,
          file: string,
          args: ReadonlyArray<string>,
        ) {
          return (yield* probeWithOutput(binary, file, args)).ok;
        });

        const extractFfmpegLabel = (stdout: string): string | undefined => {
          const parsed = parseFfmpegVersion(stdout);
          if (parsed) return parsed.label;
          const firstLine = stdout.split(/\r?\n/, 1)[0]?.trim();
          return firstLine || undefined;
        };

        const extractYtDlpLabel = (stdout: string): string | undefined =>
          parseYtDlpVersion(stdout) ?? (stdout.split(/\r?\n/, 1)[0]?.trim() || undefined);

        const probeFfmpegPair = (ffmpegFile: string, ffprobeFile: string) =>
          Effect.gen(function* () {
            const [ffmpegProbe, ffprobeOk] = yield* Effect.all(
              [
                probeWithOutput("ffmpeg", ffmpegFile, ["-version"]),
                probe("ffprobe", ffprobeFile, ["-version"]),
              ],
              { concurrency: "unbounded" },
            );
            return { ffmpegProbe, ffprobeOk };
          });

        const resolveFfmpegCandidate = Effect.gen(function* () {
          const saved = readSavedToolchainConfigSync(userDataDir);
          if (saved) {
            if (existsSync(saved.ffmpegPath) && existsSync(saved.ffprobePath)) {
              const probed = yield* probeFfmpegPair(saved.ffmpegPath, saved.ffprobePath);
              if (probed.ffmpegProbe.ok && probed.ffprobeOk) {
                return {
                  ffmpeg: saved.ffmpegPath,
                  ffprobe: saved.ffprobePath,
                  source: "custom" as const,
                  ffmpegStdout: probed.ffmpegProbe.stdout,
                };
              }
            }
            yield* Effect.promise(() => clearSavedToolchainConfig(userDataDir));
          }

          const sysFfmpeg = findExecutable(exeName("ffmpeg")) ?? findExecutable("ffmpeg");
          const sysFfprobe = findExecutable(exeName("ffprobe")) ?? findExecutable("ffprobe");
          if (sysFfmpeg && sysFfprobe) {
            const probed = yield* probeFfmpegPair(sysFfmpeg, sysFfprobe);
            if (probed.ffmpegProbe.ok && probed.ffprobeOk) {
              return {
                ffmpeg: sysFfmpeg,
                ffprobe: sysFfprobe,
                source: "system" as const,
                ffmpegStdout: probed.ffmpegProbe.stdout,
              };
            }
          }

          if (existsSync(defaultFfmpegPath) && existsSync(defaultFfprobePath)) {
            const probed = yield* probeFfmpegPair(defaultFfmpegPath, defaultFfprobePath);
            if (probed.ffmpegProbe.ok && probed.ffprobeOk) {
              return {
                ffmpeg: defaultFfmpegPath,
                ffprobe: defaultFfprobePath,
                source: "managed" as const,
                ffmpegStdout: probed.ffmpegProbe.stdout,
              };
            }
          }

          if (Option.isSome(maybeResolver)) {
            const resolved = yield* maybeResolver.value.resolveBinary("ffmpeg").pipe(Effect.option);
            const resolvedProbe = yield* maybeResolver.value
              .resolveBinary("ffprobe")
              .pipe(Effect.option);
            if (Option.isSome(resolved) && Option.isSome(resolvedProbe)) {
              const probed = yield* probeFfmpegPair(resolved.value, resolvedProbe.value);
              if (probed.ffmpegProbe.ok && probed.ffprobeOk) {
                const source =
                  resolve(resolved.value) === resolve(defaultFfmpegPath) &&
                  resolve(resolvedProbe.value) === resolve(defaultFfprobePath)
                    ? ("managed" as const)
                    : ("system" as const);
                return {
                  ffmpeg: resolved.value,
                  ffprobe: resolvedProbe.value,
                  source,
                  ffmpegStdout: probed.ffmpegProbe.stdout,
                };
              }
            }
          }

          return null;
        });

        const checkFfmpegStatus = Effect.gen(function* () {
          const pair = yield* resolveFfmpegCandidate;
          if (!pair) {
            return {
              ready: false,
              outdated: false,
              version: undefined as string | undefined,
              source: undefined as "managed" | "system" | "custom" | undefined,
              ffmpegPath: undefined as string | undefined,
              ffprobePath: undefined as string | undefined,
            };
          }
          const version = extractFfmpegLabel(pair.ffmpegStdout);
          const satisfied = isFfmpegVersionSatisfied(pair.ffmpegStdout, minVersions.ffmpeg);
          return {
            ready: satisfied,
            outdated: !satisfied,
            version,
            source: pair.source,
            ffmpegPath: pair.ffmpeg,
            ffprobePath: pair.ffprobe,
          };
        });

        const checkYtDlpStatus = Effect.gen(function* () {
          let target: string | null = null;
          let source: "managed" | "system" | undefined;
          if (existsSync(ytDlpPath)) {
            target = ytDlpPath;
            source = "managed";
          } else if (Option.isSome(maybeResolver)) {
            const resolved = yield* maybeResolver.value.resolveBinary("yt-dlp").pipe(Effect.option);
            if (Option.isSome(resolved)) {
              target = resolved.value;
              source = resolve(resolved.value) === resolve(ytDlpPath) ? "managed" : "system";
            }
          }
          if (!target) {
            return {
              ready: false,
              outdated: false,
              version: undefined as string | undefined,
              source: undefined as "managed" | "system" | undefined,
            };
          }
          const ytProbe = yield* probeWithOutput("yt-dlp", target, ["--version"]);
          if (!ytProbe.ok) {
            return {
              ready: false,
              outdated: false,
              version: undefined as string | undefined,
              source,
            };
          }
          const version = extractYtDlpLabel(ytProbe.stdout);
          const satisfied = isYtDlpVersionSatisfied(ytProbe.stdout, minVersions.ytDlp);
          return {
            ready: satisfied,
            outdated: !satisfied,
            version,
            source,
          };
        });

        const computeManagedSizeBytes = (activeFfmpeg?: string, activeFfprobe?: string) =>
          Effect.tryPromise({
            try: async () => {
              let total = 0;
              const resolvedActiveFfmpeg = activeFfmpeg ? resolve(activeFfmpeg) : undefined;
              const resolvedActiveFfprobe = activeFfprobe ? resolve(activeFfprobe) : undefined;
              for (const file of [
                ytDlpPath,
                join(binDir, exeName("ffmpeg")),
                join(binDir, exeName("ffprobe")),
              ]) {
                const resolvedFile = resolve(file);
                if (
                  resolvedFile === resolvedActiveFfmpeg ||
                  resolvedFile === resolvedActiveFfprobe
                ) {
                  continue;
                }
                try {
                  total += (await stat(file)).size;
                } catch {
                  // Missing file contributes 0 bytes.
                }
              }
              return total;
            },
            catch: () => 0,
          }).pipe(Effect.orElseSucceed(() => 0));

        const getFfmpegVersion = Effect.gen(function* () {
          const pair = yield* resolveFfmpegCandidate;
          if (!pair) {
            return yield* fail("ffmpeg", "FFmpeg binary not found");
          }
          return extractFfmpegLabel(pair.ffmpegStdout) ?? "unknown";
        });

        const getStatus = Effect.gen(function* () {
          const [ffmpegState, ytDlpState] = yield* Effect.all(
            [checkFfmpegStatus, checkYtDlpStatus],
            { concurrency: "unbounded" },
          );
          const managedBinariesSizeBytes = yield* computeManagedSizeBytes(
            ffmpegState.ffmpegPath,
            ffmpegState.ffprobePath,
          );
          const status: BinariesStatus = {
            ffmpeg: ffmpegState.ready,
            ytDlp: ytDlpState.ready,
            ffmpegVersion: ffmpegState.version,
            ytDlpVersion: ytDlpState.version,
            ffmpegOutdated: ffmpegState.outdated,
            ytDlpOutdated: ytDlpState.outdated,
            ffmpegMinVersion: ffmpegMinLabel,
            ytDlpMinVersion: ytDlpMinLabel,
            ffmpegSource: ffmpegState.source,
            ffmpegPath: ffmpegState.ffmpegPath,
            ffprobePath: ffmpegState.ffprobePath,
            ytDlpSource: ytDlpState.source,
            managedBinariesSizeBytes,
          };
          yield* Effect.logInfo("Binaries status", status);
          return status;
        }).pipe(
          Effect.catch(() =>
            Effect.succeed<BinariesStatus>({
              ffmpeg: false,
              ytDlp: false,
              ffmpegMinVersion: ffmpegMinLabel,
              ytDlpMinVersion: ytDlpMinLabel,
            }),
          ),
        );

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
                  const bytes = new Uint8Array(await response.arrayBuffer());
                  await writeFile(dest, bytes);
                  const resolvedTotal = totalBytes ?? bytes.byteLength;
                  onProgress?.(bytes.byteLength, resolvedTotal);
                  return { downloadedBytes: bytes.byteLength, totalBytes: resolvedTotal };
                }

                const reader = response.body.getReader();
                const writer = createWriteStream(dest);
                let downloadedBytes = 0;
                let lastEmittedBytes = 0;
                let lastEmittedAt = Date.now();

                try {
                  while (true) {
                    resetStallTimer();
                    const { done, value } = await reader.read();
                    if (done) break;
                    if (!writer.write(value)) {
                      await once(writer, "drain");
                    }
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
                  writer.end();
                  await once(writer, "finish");
                } catch (err) {
                  writer.destroy();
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

        const ensureDir = (binary: string, dir: string) =>
          Effect.tryPromise({
            try: () => mkdir(dir, { recursive: true }),
            catch: (cause) => fail(binary, `Failed to create ${dir}`, cause),
          });

        const ensureWritableDir = (binary: string, dir: string) =>
          Effect.tryPromise({
            try: async () => {
              await mkdir(dir, { recursive: true });
              const probeFile = join(dir, `.grabbr-write-test-${process.pid}-${Date.now()}`);
              await writeFile(probeFile, "", "utf8");
              await rm(probeFile, { force: true }).catch(() => undefined);
            },
            catch: (cause) =>
              fail(
                binary,
                `Cannot write to folder ${dir}. Choose a writable folder and try again.`,
                cause,
              ),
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
          yield* ensureDir("yt-dlp", binDir);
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

          const staging = join(binDir, `yt-dlp.staging${isWindows ? ".exe" : ""}`);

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
              const probed = yield* probeWithOutput("yt-dlp", staging, ["--version"]);
              if (!probed.ok) {
                return yield* fail("yt-dlp", "Downloaded yt-dlp did not run (--version failed)");
              }
              if (!isYtDlpVersionSatisfied(probed.stdout, minVersions.ytDlp)) {
                const got = extractYtDlpLabel(probed.stdout) ?? "unknown";
                return yield* fail(
                  "yt-dlp",
                  `Downloaded yt-dlp (${got}) is older than required version ${ytDlpMinLabel}`,
                );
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
          if (isZip && (os === "darwin" || (os === "linux" && findExecutable("unzip")))) {
            return ChildProcess.make("unzip", ["-o", "-q", archive, "-d", extractDir]);
          }
          return ChildProcess.make("tar", ["-xf", archive, "-C", extractDir]);
        };

        const installArchiveBinaries = Effect.fn("BinarySetup.installArchiveBinaries")(function* (
          installDir: string,
          url: string,
          checksumUrl: string | undefined,
          strictChecksum: boolean,
          binaries: ReadonlyArray<{ readonly name: string; readonly args: ReadonlyArray<string> }>,
          os: OS,
          onDownloadProgress?: (downloadedBytes: number, totalBytes?: number) => void,
          onDownloadComplete?: () => void,
        ) {
          const targetFfmpegPath = join(installDir, exeName("ffmpeg"));
          const targetFfprobePath = join(installDir, exeName("ffprobe"));
          const isZip = url.endsWith(".zip") || url.includes("/zip");
          const suffix = isZip ? "zip" : url.endsWith(".tar.xz") ? "tar.xz" : "tar";
          const unique = crypto.randomUUID();
          const archive = join(tmpdir(), `grabbr-ffmpeg-${unique}.${suffix}`);
          const extractDir = join(tmpdir(), `grabbr-ffmpeg-extract-${unique}`);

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
                  const dest = base === "ffprobe" ? targetFfprobePath : targetFfmpegPath;
                  const staging = join(installDir, `${base}.staging${isWindows ? ".exe" : ""}`);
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
                      const probed = yield* probeWithOutput("ffmpeg", staging, args);
                      if (!probed.ok) {
                        return yield* fail(
                          "ffmpeg",
                          `Installed ${name} did not run (${args[0]} failed)`,
                        );
                      }
                      if (
                        base === "ffmpeg" &&
                        !isFfmpegVersionSatisfied(probed.stdout, minVersions.ffmpeg)
                      ) {
                        const got = extractFfmpegLabel(probed.stdout) ?? "unknown";
                        return yield* fail(
                          "ffmpeg",
                          `Downloaded FFmpeg (${got}) is older than required version ${ffmpegMinLabel}`,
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

        const persistAndCleanupFfmpeg = (
          installedFfmpeg: string,
          installedFfprobe: string,
          explicitTarget: boolean,
        ) =>
          Effect.tryPromise({
            try: async () => {
              const normalizedDefaultDir = normalizeNativePath(defaultFfmpegBinDir);
              const normalizedInstalledDir = normalizeNativePath(dirname(installedFfmpeg));
              if (explicitTarget || normalizedInstalledDir !== normalizedDefaultDir) {
                await saveToolchainConfig(userDataDir, installedFfmpeg, installedFfprobe);
              } else {
                await clearSavedToolchainConfig(userDataDir);
              }
              await cleanupLegacyFfmpegBinDir(binDir, {
                ffmpegPath: installedFfmpeg,
                ffprobePath: installedFfprobe,
              });
            },
            catch: (cause) => fail("ffmpeg", "Failed to save FFmpeg location", cause),
          });

        const setupFfmpegOnce = (options?: { readonly targetDir?: string }) =>
          Effect.gen(function* () {
            const normalizedTarget = options?.targetDir?.trim()
              ? normalizeNativePath(options.targetDir)
              : undefined;
            const installDir = normalizedTarget
              ? resolveInstallTargetDir(normalizedTarget)
              : defaultFfmpegBinDir;
            const targetFfmpegPath = join(installDir, exeName("ffmpeg"));
            const targetFfprobePath = join(installDir, exeName("ffprobe"));

            if (normalizedTarget && existsSync(targetFfmpegPath) && existsSync(targetFfprobePath)) {
              const probed = yield* probeFfmpegPair(targetFfmpegPath, targetFfprobePath);
              if (
                probed.ffmpegProbe.ok &&
                probed.ffprobeOk &&
                isFfmpegVersionSatisfied(probed.ffmpegProbe.stdout, minVersions.ffmpeg)
              ) {
                yield* persistAndCleanupFfmpeg(targetFfmpegPath, targetFfprobePath, true);
                return;
              }
            }

            yield* ensureWritableDir("ffmpeg", installDir);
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
                  installDir,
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

            yield* persistAndCleanupFfmpeg(
              targetFfmpegPath,
              targetFfprobePath,
              Boolean(normalizedTarget),
            );
          });

        const useExistingFfmpegOnce = (selectedPath: string) =>
          Effect.gen(function* () {
            const selection = yield* Effect.tryPromise({
              try: () => resolveFfmpegSelection(selectedPath),
              catch: (cause) => fail("ffmpeg", "Failed to inspect selected FFmpeg path", cause),
            });
            if (!selection.ok) {
              return yield* fail("ffmpeg", selection.message);
            }

            const ffmpegBin = exeName("ffmpeg");
            const ffprobeBin = exeName("ffprobe");
            const probed = yield* probeFfmpegPair(selection.ffmpegPath, selection.ffprobePath);
            if (!probed.ffmpegProbe.ok) {
              return yield* fail(
                "ffmpeg",
                `Selected ${ffmpegBin} failed to run (-version check failed).`,
              );
            }
            if (!probed.ffprobeOk) {
              return yield* fail(
                "ffmpeg",
                `Found ${ffprobeBin} beside ${ffmpegBin}, but it failed to run (-version check failed).`,
              );
            }
            if (!isFfmpegVersionSatisfied(probed.ffmpegProbe.stdout, minVersions.ffmpeg)) {
              const got = extractFfmpegLabel(probed.ffmpegProbe.stdout) ?? "unknown";
              return yield* fail(
                "ffmpeg",
                `Selected FFmpeg (${got}) is older than required version ${ffmpegMinLabel}`,
              );
            }

            yield* persistAndCleanupFfmpeg(selection.ffmpegPath, selection.ffprobePath, true);
            return yield* getStatus;
          });

        const cleanupLegacyFfmpeg = Effect.gen(function* () {
          const pair = yield* resolveFfmpegCandidate;
          if (!pair || !isFfmpegVersionSatisfied(pair.ffmpegStdout, minVersions.ffmpeg)) return;
          yield* Effect.promise(() =>
            cleanupLegacyFfmpegBinDir(binDir, {
              ffmpegPath: pair.ffmpeg,
              ffprobePath: pair.ffprobe,
            }),
          );
        });

        const removeDownloadedBinariesOnce = Effect.gen(function* () {
          const pair = yield* resolveFfmpegCandidate;
          yield* Effect.tryPromise({
            try: async () => {
              await rm(ytDlpPath, { force: true });
              await cleanupLegacyFfmpegBinDir(
                binDir,
                pair ? { ffmpegPath: pair.ffmpeg, ffprobePath: pair.ffprobe } : undefined,
              );
              await rmdir(binDir).catch(() => undefined);
            },
            catch: (cause) => fail("binaries", "Failed to remove downloaded binaries", cause),
          });
          return yield* getStatus;
        });

        const setupFfmpeg = (options?: { readonly targetDir?: string }) =>
          ffmpegSemaphore.withPermit(setupFfmpegOnce(options));
        const setupYtDlp = ytDlpSemaphore.withPermit(setupYtDlpOnce);
        const useExistingFfmpeg = (selectedPath: string) =>
          ffmpegSemaphore.withPermit(useExistingFfmpegOnce(selectedPath));
        const removeDownloadedBinaries = ffmpegSemaphore.withPermit(
          ytDlpSemaphore.withPermit(removeDownloadedBinariesOnce),
        );
        const subscribeProgress = Stream.fromPubSub(progressPubSub);

        return BinarySetup.of({
          getStatus,
          getFfmpegVersion,
          setupFfmpeg,
          setupYtDlp,
          useExistingFfmpeg,
          cleanupLegacyFfmpeg,
          removeDownloadedBinaries,
          subscribeProgress,
        });
      }),
    );

  static readonly layer: Layer.Layer<BinarySetup, never, ChildProcessSpawner.ChildProcessSpawner> =
    Layer.unwrap(
      Effect.promise(async () => {
        const { app } = await import("electron");
        const userDataDir = app.getPath("userData");
        return BinarySetup.makeLayer({
          binDir: join(userDataDir, "bin"),
          userDataDir,
          ffmpegBinDir: resolveDefaultFfmpegBinDir(),
          checkResolverFallback: true,
        });
      }),
    );
}
