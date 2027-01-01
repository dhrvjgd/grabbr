import { createHash } from "node:crypto";
import { once } from "node:events";
import { createReadStream, createWriteStream, lstatSync } from "node:fs";
import {
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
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
import { type YtdlpUpdateChannel, YtdlpUpdateChannelEnum } from "@grabbr/shared/ytdlp";
import { Cache, Context, Effect, Layer, Option, PubSub, Schedule, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BinarySetupError } from "../errors.ts";
import { renameWithRetry } from "../lib/download-staging.ts";
import {
  cleanupLegacyFfmpegBinDir,
  clearSavedToolchainConfig,
  findSystemFfmpegPair,
  isExecutableFileSync,
  normalizeNativePath,
  readSavedToolchainConfigSync,
  resolveDefaultFfmpegBinDir,
  resolveFfmpegSelection,
  resolveInstallTargetDir,
  saveToolchainConfig,
} from "../lib/ffmpeg-toolchain.ts";
import { findExecutable } from "../lib/which.ts";
import { BinaryResolver } from "./BinaryResolver.ts";
import { PreferencesRepository } from "./PreferencesRepository.ts";

const DOWNLOAD_STALL_TIMEOUT_MS = 45_000;
const CHECKSUM_TIMEOUT_MS = 15_000;
const DOWNLOAD_MAX_RETRIES = 2;

class HttpStatusError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status} downloading ${url}`);
    this.name = "HttpStatusError";
  }
}

const requestHeadersForUrl = (rawUrl: string): Record<string, string> => {
  const headers: Record<string, string> = { "User-Agent": "grabbr" };
  const ghToken = process.env["GITHUB_TOKEN"]?.trim();
  if (!ghToken) return headers;
  try {
    // Only attach GitHub credentials to exact github.com requests.
    if (new URL(rawUrl).origin === "https://github.com") {
      headers["Authorization"] = `Bearer ${ghToken}`;
    }
  } catch {
    // Invalid URLs fail when passed to fetch.
  }
  return headers;
};

const isRetryableDownloadError = (err: BinarySetupError): boolean => {
  if (err.cause instanceof HttpStatusError) {
    const { status } = err.cause;
    return status >= 500 || status === 408 || status === 429;
  }
  return true;
};

const buildWindowsZipExtractScript = (archive: string, extractDir: string): string => {
  const escapedArchive = archive.replace(/'/g, "''");
  const escapedDest = extractDir.replace(/'/g, "''");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    `[System.IO.Compression.ZipFile]::ExtractToDirectory('${escapedArchive}', '${escapedDest}')`,
  ].join("; ");
  return Buffer.from(script, "utf16le").toString("base64");
};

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

const safeUrlBasename = (rawUrl: string, fallback: string): string => {
  try {
    return basename(new URL(rawUrl).pathname) || fallback;
  } catch {
    return fallback;
  }
};

const resolveGitHubReleaseTag = async (
  repo: string,
  signal?: AbortSignal,
): Promise<string | null> => {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener("abort", onParentAbort, { once: true });
    try {
      const releaseUrl = `https://github.com/${repo}/releases/latest`;
      const res = await fetch(releaseUrl, {
        method: "HEAD",
        redirect: "manual",
        headers: requestHeadersForUrl(releaseUrl),
        signal: controller.signal,
      });
      const location = res.headers.get("location");
      if (location) {
        const parsed = new URL(location, "https://github.com");
        const prefix = `/${repo}/releases/tag/`;
        if (parsed.origin === "https://github.com" && parsed.pathname.startsWith(prefix)) {
          const tag = parsed.pathname.slice(prefix.length);
          if (tag && !tag.includes("/")) return tag;
        }
      }
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onParentAbort);
    }
  } catch {
    // Installers can fall back to their channel's latest download URL.
  }
  return null;
};

export const resolveYtDlpRelease = async (
  channel: YtdlpUpdateChannel = YtdlpUpdateChannelEnum.STABLE,
  signal?: AbortSignal,
) => {
  const repo =
    channel === YtdlpUpdateChannelEnum.NIGHTLY ? "yt-dlp/yt-dlp-nightly-builds" : "yt-dlp/yt-dlp";
  const tag = await resolveGitHubReleaseTag(repo, signal);
  const baseUrl = `https://github.com/${repo}/releases/${tag ? `download/${tag}` : "latest/download"}`;
  return { tag, baseUrl };
};

const resolvePinnedFfmpegBaseUrl = async (signal?: AbortSignal): Promise<string> => {
  const repo = "yt-dlp/FFmpeg-Builds";
  const tag = await resolveGitHubReleaseTag(repo, signal);
  return `https://github.com/${repo}/releases/download/${tag ?? "latest"}`;
};

type OS = "win32" | "darwin" | "linux";
type ARCH = "x64" | "arm64";

const YTDLP_FILENAMES: Record<OS, Partial<Record<ARCH, string>>> = {
  win32: {
    x64: "yt-dlp.exe",
    arm64: "yt-dlp.exe",
  },
  darwin: {
    arm64: "yt-dlp_macos",
  },
  linux: {
    x64: "yt-dlp_linux",
    arm64: "yt-dlp_linux_aarch64",
  },
};

const ytDlpFilenameFor = (os: string, arch: string): string | undefined => {
  const osMap = (YTDLP_FILENAMES as Record<string, Partial<Record<string, string>> | undefined>)[
    os
  ];
  return osMap?.[arch];
};

const ffmpegArchivesFor = (
  os: string,
  arch: string,
  baseUrl: string,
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
  const checksumsUrl = `${baseUrl}/checksums.sha256`;
  switch (os) {
    case "win32":
      return [
        {
          url:
            arch === "arm64"
              ? `${baseUrl}/ffmpeg-master-latest-winarm64-gpl.zip`
              : `${baseUrl}/ffmpeg-master-latest-win64-gpl.zip`,
          checksumUrl: checksumsUrl,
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
              ? `${baseUrl}/ffmpeg-master-latest-linuxarm64-gpl.tar.xz`
              : `${baseUrl}/ffmpeg-master-latest-linux64-gpl.tar.xz`,
          checksumUrl: checksumsUrl,
          binaries: [
            { name: "ffmpeg", args: ["-version"] },
            { name: "ffprobe", args: ["-version"] },
          ],
        },
      ];
    case "darwin":
      if (arch !== "arm64") {
        return undefined;
      }
      // evermeet.cx publishes no checksum manifest for these endpoints
      // (and yt-dlp FFmpeg-Builds publishes no macOS artifacts), so the
      // downloaded binaries are verified by probing `-version`.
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
    if (entry.isSymbolicLink()) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = await findFile(full, name);
      if (hit) return hit;
    } else if (entry.isFile() && entry.name === name) {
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
      readonly forceDownload?: boolean;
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
        const preferences = yield* Effect.serviceOption(PreferencesRepository);
        const maybeResolver = config.checkResolverFallback
          ? yield* Effect.serviceOption(BinaryResolver)
          : Option.none();
        const ffmpegSemaphore = yield* Semaphore.make(1);
        const ytDlpSemaphore = yield* Semaphore.make(1);
        const progressPubSub = yield* PubSub.sliding<BinarySetupProgressPayload>({
          capacity: 256,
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
                ChildProcess.make(file, args, { windowsHide: true, stderr: "ignore" }),
              );
              const [stdout, exitCode] = yield* Effect.all(
                [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
                { concurrency: "unbounded" },
              );
              const output = stdout.trim();
              const matchesTool =
                args[0] !== "-version" || output.split(/\s+/, 1)[0]?.toLowerCase() === binary;
              return {
                ok: exitCode === ChildProcessSpawner.ExitCode(0) && matchesTool,
                stdout: output,
              };
            }),
          ).pipe(
            Effect.timeoutOrElse({
              duration: "12 seconds",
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

        const recordFfmpegProbe = Option.getOrUndefined(maybeResolver)?.recordFfmpegProbe;
        // Share overlapping version checks from startup, status and settings.
        // A later check must be able to see a repaired or replaced executable.
        const pendingPairProbes = yield* Cache.make({
          capacity: 4,
          timeToLive: 0,
          lookup: ([ffmpegFile, ffprobeFile]: readonly [string, string]) =>
            Effect.gen(function* () {
              const [ffmpegProbe, ffprobeOk] = yield* Effect.all(
                [
                  probeWithOutput("ffmpeg", ffmpegFile, ["-version"]),
                  probe("ffprobe", ffprobeFile, ["-version"]),
                ],
                { concurrency: "unbounded" },
              );
              recordFfmpegProbe?.(ffmpegFile, ffmpegProbe.ok && ffprobeOk);
              return { ffmpegProbe, ffprobeOk };
            }),
        });
        const probeFfmpegPair = (ffmpegFile: string, ffprobeFile: string) =>
          Cache.get(pendingPairProbes, [ffmpegFile, ffprobeFile]);

        const resolveFfmpegCandidate = Effect.gen(function* () {
          // Match the resolver's search order. Test each installation at most
          // once per check, including when the saved or shared folder is on PATH.
          const failed = new Set<string>();
          const checkPair = (
            ffmpeg: string,
            ffprobe: string,
            source: NonNullable<BinariesStatus["ffmpegSource"]>,
          ) =>
            Effect.gen(function* () {
              const { ffmpegProbe, ffprobeOk } = yield* probeFfmpegPair(ffmpeg, ffprobe);
              if (ffmpegProbe.ok && ffprobeOk) {
                return { ffmpeg, ffprobe, source, ffmpegStdout: ffmpegProbe.stdout };
              }
              failed.add(ffmpeg);
              return null;
            });

          const saved = readSavedToolchainConfigSync(userDataDir);
          if (saved) {
            if (isExecutableFileSync(saved.ffmpegPath) && isExecutableFileSync(saved.ffprobePath)) {
              const pair = yield* checkPair(saved.ffmpegPath, saved.ffprobePath, "custom");
              if (pair) return pair;
            }
            // Keep toolchain.json so a temporary failure can recover on the next check.
            yield* Effect.logWarning("Saved FFmpeg toolchain is currently unavailable", saved);
          }

          while (true) {
            const system = findSystemFfmpegPair(failed);
            if (!system) break;
            const pair = yield* checkPair(system.ffmpeg, system.ffprobe, "system");
            if (pair) return pair;
          }

          if (
            !failed.has(defaultFfmpegPath) &&
            isExecutableFileSync(defaultFfmpegPath) &&
            isExecutableFileSync(defaultFfprobePath)
          ) {
            const pair = yield* checkPair(defaultFfmpegPath, defaultFfprobePath, "managed");
            if (pair) return pair;
          }

          if (Option.isSome(maybeResolver)) {
            const resolver = maybeResolver.value;
            // Recording a failed probe lets the resolver try the next bundled pair.
            while (true) {
              const ffmpeg = yield* resolver.resolveBinary("ffmpeg").pipe(Effect.option);
              if (Option.isNone(ffmpeg) || failed.has(ffmpeg.value)) break;
              const ffprobe = yield* resolver.resolveBinary("ffprobe").pipe(Effect.option);
              if (Option.isNone(ffprobe)) break;
              const managed =
                resolve(ffmpeg.value) === resolve(defaultFfmpegPath) &&
                resolve(ffprobe.value) === resolve(defaultFfprobePath);
              const pair = yield* checkPair(
                ffmpeg.value,
                ffprobe.value,
                managed ? "managed" : "system",
              );
              if (pair) return pair;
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
          const filtersProbe = yield* probeWithOutput("ffmpeg", pair.ffmpeg, [
            "-hide_banner",
            "-filters",
          ]);
          const hdrTonemapFilter =
            filtersProbe.ok && /\bzscale\b/.test(filtersProbe.stdout)
              ? ("zscale" as const)
              : filtersProbe.ok
                ? ("none" as const)
                : undefined;
          return {
            ready: satisfied,
            outdated: !satisfied,
            version,
            source: pair.source,
            ffmpegPath: pair.ffmpeg,
            ffprobePath: pair.ffprobe,
            hdrTonemapFilter,
          };
        });

        const checkYtDlpStatus = Effect.gen(function* () {
          let target: string | null = null;
          let source: "managed" | "system" | undefined;
          if (isExecutableFileSync(ytDlpPath)) {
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
            hdrTonemapFilter: ffmpegState.hdrTonemapFilter,
          };
          yield* Effect.logInfo("Binaries status", status);
          return status;
        }).pipe(
          Effect.catch((cause) =>
            Effect.logWarning("Failed reading binary status", cause).pipe(
              Effect.as<BinariesStatus>({
                ffmpeg: false,
                ytDlp: false,
                ffmpegMinVersion: ffmpegMinLabel,
                ytDlpMinVersion: ytDlpMinLabel,
              }),
            ),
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
            try: async (signal) => {
              const controller = new AbortController();
              const onAbort = () => controller.abort(signal.reason);
              signal.addEventListener("abort", onAbort, { once: true });
              let stallTimer: ReturnType<typeof setTimeout> | undefined;
              const resetStallTimer = () => {
                if (stallTimer) clearTimeout(stallTimer);
                stallTimer = setTimeout(() => {
                  controller.abort(new Error(`Download stalled while fetching ${url}`));
                }, DOWNLOAD_STALL_TIMEOUT_MS);
              };

              resetStallTimer();
              try {
                const response = await fetch(url, {
                  headers: requestHeadersForUrl(url),
                  signal: controller.signal,
                });
                if (!response.ok) {
                  throw new HttpStatusError(response.status, url);
                }

                const contentLengthRaw = response.headers.get("content-length");
                const parsedLength = contentLengthRaw ? Number(contentLengthRaw) : NaN;
                const totalBytes =
                  Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : undefined;

                onProgress?.(0, totalBytes);
                const hasher = createHash("sha256");

                if (!response.body) {
                  const bytes = new Uint8Array(await response.arrayBuffer());
                  hasher.update(bytes);
                  await writeFile(dest, bytes);
                  const resolvedTotal = totalBytes ?? bytes.byteLength;
                  onProgress?.(bytes.byteLength, resolvedTotal);
                  return {
                    downloadedBytes: bytes.byteLength,
                    totalBytes: resolvedTotal,
                    sha256: hasher.digest("hex"),
                  };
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
                    hasher.update(value);
                    if (!writer.write(value)) {
                      await once(writer, "drain", { signal: controller.signal });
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
                  await once(writer, "finish", { signal: controller.signal });
                } catch (err) {
                  await reader.cancel().catch(() => undefined);
                  if (!writer.closed) {
                    const closed = once(writer, "close").catch(() => undefined);
                    writer.destroy();
                    await closed;
                  }
                  throw err;
                }

                onProgress?.(downloadedBytes, totalBytes);
                return { downloadedBytes, totalBytes, sha256: hasher.digest("hex") };
              } finally {
                if (stallTimer) clearTimeout(stallTimer);
                signal.removeEventListener("abort", onAbort);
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

        const downloadWithRetry = (
          binary: string,
          url: string,
          dest: string,
          onProgress?: (downloadedBytes: number, totalBytes?: number) => void,
        ) =>
          downloadTo(binary, url, dest, onProgress).pipe(
            Effect.retry({
              schedule: Schedule.exponential("500 millis"),
              times: DOWNLOAD_MAX_RETRIES,
              while: isRetryableDownloadError,
            }),
          );

        const verifyChecksum = Effect.fn("BinarySetup.verifyChecksum")(function* (
          binary: string,
          filePath: string,
          checksumUrl: string,
          targetFilename: string,
          strict: boolean,
          precomputedSha256?: string,
        ) {
          const checksumText = yield* Effect.tryPromise({
            try: async (signal) => {
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), CHECKSUM_TIMEOUT_MS);
              const onAbort = () => controller.abort(signal.reason);
              signal.addEventListener("abort", onAbort, { once: true });
              try {
                const res = await fetch(checksumUrl, {
                  headers: requestHeadersForUrl(checksumUrl),
                  signal: controller.signal,
                });
                if (!res.ok) {
                  throw new Error(`HTTP ${res.status} fetching ${checksumUrl}`);
                }
                return await res.text();
              } finally {
                clearTimeout(timer);
                signal.removeEventListener("abort", onAbort);
              }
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

          if (checksumText === null) return;

          const expected = parseSha256Sums(checksumText, targetFilename);
          if (!expected) {
            if (strict) {
              return yield* fail(binary, `Checksum entry missing for ${targetFilename}`);
            }
            yield* Effect.logWarning(`Checksum entry missing for ${targetFilename}`);
            return;
          }

          const actual =
            precomputedSha256 ??
            (yield* Effect.tryPromise({
              try: () => sha256File(filePath),
              catch: (cause) =>
                fail(binary, `Failed computing SHA-256 for ${targetFilename}`, cause),
            }));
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
          let checksumTarget = url
            ? safeUrlBasename(url, filename ?? "yt-dlp")
            : (filename ?? "yt-dlp");

          if (!url && filename) {
            const channel = Option.isSome(preferences)
              ? yield* preferences.value.get("base.general.updateChannel")
              : undefined;
            const { baseUrl } = yield* Effect.tryPromise({
              try: (signal) => resolveYtDlpRelease(channel, signal),
              catch: (cause) => fail("yt-dlp", "Failed resolving latest yt-dlp release", cause),
            });
            url = `${baseUrl}/${filename}`;
            checksumUrl = checksumUrl ?? `${baseUrl}/SHA2-256SUMS`;
            checksumTarget = filename;
          }

          const staging = join(
            binDir,
            `yt-dlp-${crypto.randomUUID()}.staging${isWindows ? ".exe" : ""}`,
          );

          yield* Effect.ensuring(
            Effect.gen(function* () {
              const { downloadedBytes, totalBytes, sha256 } = yield* downloadWithRetry(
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
                message: checksumUrl ? "Verifying checksum…" : "Verifying yt-dlp…",
              });
              if (checksumUrl) {
                yield* verifyChecksum("yt-dlp", staging, checksumUrl, checksumTarget, true, sha256);
              }
              yield* makeExecutable(staging, "yt-dlp");
              emitProgress({
                binary: "yt-dlp",
                phase: "installing",
                downloadedBytes,
                totalBytes,
                message: "Verifying yt-dlp…",
              });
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
                try: () => renameWithRetry(staging, ytDlpPath),
                catch: (cause) => fail("yt-dlp", `Failed to install yt-dlp to ${ytDlpPath}`, cause),
              });
            }),
            Effect.promise(() => rm(staging, { force: true }).catch(() => undefined)),
          );
        });

        const extractArchive = (archive: string, extractDir: string, isZip: boolean, os: OS) => {
          if (isZip) {
            if (os === "win32") {
              const systemTar = join(
                process.env["SystemRoot"] || "C:\\Windows",
                "System32",
                "tar.exe",
              );
              return ChildProcess.make(systemTar, ["-xf", archive, "-C", extractDir], {
                stdout: "ignore",
              });
            }
            if (os === "darwin" || findExecutable("unzip")) {
              return ChildProcess.make("unzip", ["-o", "-q", archive, "-d", extractDir], {
                stdout: "ignore",
              });
            }
            return null;
          }
          return ChildProcess.make("tar", ["-xf", archive, "-C", extractDir], {
            stdout: "ignore",
          });
        };

        const runExtractor = (cmd: ChildProcess.Command, archive: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(cmd);
              const [errOut, code] = yield* Effect.all(
                [handle.stderr.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
                { concurrency: "unbounded" },
              );
              return { exitCode: code, stderr: errOut.trim() };
            }),
          ).pipe(
            Effect.timeoutOrElse({
              duration: "2 minutes",
              orElse: () => Effect.fail(fail("ffmpeg", `Extraction timed out for ${archive}`)),
            }),
            Effect.catch((cause) =>
              cause instanceof BinarySetupError
                ? Effect.fail(cause)
                : Effect.fail(fail("ffmpeg", `Extraction failed for ${archive}`, cause)),
            ),
            Effect.flatMap(({ exitCode, stderr }) =>
              exitCode === ChildProcessSpawner.ExitCode(0)
                ? Effect.void
                : Effect.fail(
                    fail(
                      "ffmpeg",
                      stderr
                        ? `Extractor exited with code ${exitCode}: ${stderr}`
                        : `Extractor exited with code ${exitCode}`,
                    ),
                  ),
            ),
          );

        const stageArchiveBinaries = Effect.fn("BinarySetup.stageArchiveBinaries")(function* (
          stagingDir: string,
          url: string,
          checksumUrl: string | undefined,
          strictChecksum: boolean,
          binaries: ReadonlyArray<{ readonly name: string; readonly args: ReadonlyArray<string> }>,
          os: OS,
          onDownloadProgress?: (downloadedBytes: number, totalBytes?: number) => void,
          onDownloadComplete?: () => void,
          onStage?: (message: string) => void,
        ) {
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
              const { sha256 } = yield* downloadWithRetry(
                "ffmpeg",
                url,
                archive,
                onDownloadProgress,
              );
              onDownloadComplete?.();
              if (checksumUrl) {
                onStage?.("Verifying checksum…");
                yield* verifyChecksum(
                  "ffmpeg",
                  archive,
                  checksumUrl,
                  safeUrlBasename(url, "ffmpeg"),
                  strictChecksum,
                  sha256,
                );
              }

              onStage?.("Extracting archive…");
              const cmd = extractArchive(archive, extractDir, isZip, os);
              if (!cmd) {
                return yield* fail(
                  "ffmpeg",
                  "Cannot extract .zip archive because `unzip` is not installed.",
                );
              }
              const extractResult = yield* runExtractor(cmd, archive).pipe(Effect.result);
              if (extractResult._tag === "Failure") {
                if (!(os === "win32" && isZip)) {
                  return yield* Effect.fail(extractResult.failure);
                }
                // Fall back to .NET ZipFile on Windows if tar.exe is unavailable or fails.
                yield* Effect.tryPromise({
                  try: async () => {
                    await rm(extractDir, { recursive: true, force: true });
                    await mkdir(extractDir, { recursive: true });
                  },
                  catch: (cause) => fail("ffmpeg", `Failed to reset ${extractDir}`, cause),
                });
                const psCmd = ChildProcess.make(
                  "powershell",
                  [
                    "-NoProfile",
                    "-NonInteractive",
                    "-EncodedCommand",
                    buildWindowsZipExtractScript(archive, extractDir),
                  ],
                  { windowsHide: true, stdout: "ignore" },
                );
                yield* runExtractor(psCmd, archive);
              }

              onStage?.(
                binaries.length === 1
                  ? `Verifying ${binaries[0]!.name.replace(/\.exe$/i, "")}…`
                  : "Verifying ffmpeg and ffprobe…",
              );
              for (const { name, args } of binaries) {
                const base = name.startsWith("ffprobe") ? "ffprobe" : "ffmpeg";
                const staging = join(stagingDir, name);
                const src = yield* Effect.tryPromise({
                  try: () => findFile(extractDir, name),
                  catch: (cause) => fail(base, `Failed searching ${name} in archive`, cause),
                });
                if (!src) {
                  return yield* fail(base, `${name} not found in archive`);
                }
                yield* Effect.tryPromise({
                  try: () => copyFile(src, staging),
                  catch: (cause) => fail(base, `Failed staging ${name} to ${staging}`, cause),
                });
                yield* makeExecutable(staging, base);
                const probed = yield* probeWithOutput(base, staging, args);
                if (!probed.ok) {
                  return yield* fail(base, `Installed ${name} did not run (${args[0]} failed)`);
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
              }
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
              recordFfmpegProbe?.(installedFfmpeg, true);
            },
            catch: (cause) => fail("ffmpeg", "Failed to save FFmpeg location", cause),
          });

        const setupFfmpegOnce = (options?: {
          readonly targetDir?: string;
          readonly forceDownload?: boolean;
        }) =>
          Effect.gen(function* () {
            const normalizedTarget = options?.targetDir?.trim()
              ? normalizeNativePath(options.targetDir)
              : undefined;
            const installDir = normalizedTarget
              ? resolveInstallTargetDir(normalizedTarget)
              : defaultFfmpegBinDir;
            const targetFfmpegPath = join(installDir, exeName("ffmpeg"));
            const targetFfprobePath = join(installDir, exeName("ffprobe"));

            if (
              !options?.forceDownload &&
              normalizedTarget &&
              isExecutableFileSync(targetFfmpegPath) &&
              isExecutableFileSync(targetFfprobePath)
            ) {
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
            const ffmpegBaseUrl = config.ffmpegUrl
              ? ""
              : yield* Effect.tryPromise({
                  try: (signal) => resolvePinnedFfmpegBaseUrl(signal),
                  catch: (cause) => fail("ffmpeg", "Failed resolving latest FFmpeg release", cause),
                });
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
              : ffmpegArchivesFor(process.platform, process.arch, ffmpegBaseUrl);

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

            const emitInstallStage = (message: string) => {
              if (remainingDownloads > 0) return;
              const agg = aggregateTotals();
              emitProgress({
                binary: "ffmpeg",
                phase: "installing",
                downloadedBytes: agg.downloaded,
                totalBytes: agg.total,
                message,
              });
            };

            // Stage every archive (including both macOS downloads) on the target
            // filesystem before replacing either executable.
            let keepBackups = false;
            yield* Effect.acquireUseRelease(
              Effect.tryPromise({
                try: () => mkdtemp(join(installDir, ".grabbr-install-")),
                catch: (cause) => fail("ffmpeg", "Failed to create tool staging folder", cause),
              }),
              (stagingDir) =>
                Effect.gen(function* () {
                  yield* Effect.forEach(
                    archives,
                    ({ url, checksumUrl, binaries }, index) =>
                      stageArchiveBinaries(
                        stagingDir,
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
                        },
                        emitInstallStage,
                      ),
                    { concurrency: "unbounded" },
                  );

                  emitInstallStage("Installing FFmpeg…");
                  // Finish both backups before touching a working pair.
                  const tools = yield* Effect.forEach(
                    [targetFfmpegPath, targetFfprobePath],
                    (dest) =>
                      Effect.tryPromise({
                        try: async () => {
                          const name = basename(dest);
                          const backup = lstatSync(dest, { throwIfNoEntry: false })
                            ? join(stagingDir, name + ".bak")
                            : undefined;
                          if (backup) await cp(dest, backup, { verbatimSymlinks: true });
                          return { name, dest, backup };
                        },
                        catch: (cause) => fail("ffmpeg", `Failed backing up ${dest}`, cause),
                      }),
                  );
                  const installed: typeof tools = [];
                  yield* Effect.gen(function* () {
                    for (const tool of tools) {
                      yield* Effect.tryPromise({
                        try: () => renameWithRetry(join(stagingDir, tool.name), tool.dest),
                        catch: (cause) => fail(tool.name, `Failed installing ${tool.dest}`, cause),
                      });
                      installed.push(tool);
                    }
                    yield* persistAndCleanupFfmpeg(
                      targetFfmpegPath,
                      targetFfprobePath,
                      Boolean(normalizedTarget),
                    );
                  }).pipe(
                    Effect.catch((error) =>
                      Effect.gen(function* () {
                        for (const { dest, backup } of installed.reverse()) {
                          const restored = yield* Effect.tryPromise(() =>
                            backup ? renameWithRetry(backup, dest) : rm(dest, { force: true }),
                          ).pipe(Effect.result);
                          if (restored._tag === "Failure") keepBackups = true;
                        }
                        if (keepBackups) {
                          return yield* fail(
                            "ffmpeg",
                            `${error.message}. Could not restore all tools. Recovery files are in ${stagingDir}`,
                            error,
                          );
                        }
                        return yield* Effect.fail(error);
                      }),
                    ),
                    Effect.uninterruptible,
                  );
                }),
              (stagingDir) =>
                keepBackups
                  ? Effect.void
                  : Effect.promise(() =>
                      rm(stagingDir, { recursive: true, force: true }).catch(() => undefined),
                    ),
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

        const cleanupLegacyFfmpeg = ffmpegSemaphore.withPermit(
          Effect.gen(function* () {
            const pair = yield* resolveFfmpegCandidate;
            if (!pair || !isFfmpegVersionSatisfied(pair.ffmpegStdout, minVersions.ffmpeg)) return;
            yield* Effect.promise(() =>
              cleanupLegacyFfmpegBinDir(binDir, {
                ffmpegPath: pair.ffmpeg,
                ffprobePath: pair.ffprobe,
              }),
            );
          }),
        );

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

        const setupFfmpeg = (options?: {
          readonly targetDir?: string;
          readonly forceDownload?: boolean;
        }) => ffmpegSemaphore.withPermit(setupFfmpegOnce(options));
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
