import { existsSync } from "node:fs";
import { mkdir, open, readdir, rm } from "node:fs/promises";
import { BlockList, isIP } from "node:net";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";

import type { DownloadOverrides, MediaProbeResult } from "@grabbr/contracts/rpc";
import { DEFAULT_MAX_CONCURRENT_DOWNLOADS, type Preferences } from "@grabbr/shared/preferences";
import { decodeMediaUrl, isPlaylistUrl, normalizeMediaUrl, sourceForUrl } from "@grabbr/shared/url";
import { isValidPlaylistItemsRange, JsRuntimesEnum } from "@grabbr/shared/ytdlp";
import {
  Cache,
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberMap,
  Layer,
  Option,
  Ref,
  Semaphore,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BinaryNotFoundError } from "../errors.ts";
import {
  cleanupStagingDir,
  cleanupStaleStagingRoots,
  createOutputStaging,
  isPathInsideDir,
  publishExclusive,
  publishOriginal,
  readStagingRegistry,
  renameWithRetry,
  resolveStagingDir,
  stageDownloadArchive,
  writeStagingRegistry,
} from "../lib/download-staging.ts";
import { parseMediaProbeResult, type RawYtDlpProbeJson } from "../lib/media-probe.ts";
import {
  applyDownloadOverrides,
  buildContainerRemuxFfmpegArgs,
  buildCoverExtraction,
  buildDownloadArgs,
  buildNetworkArgs,
  buildPlayerClientArgs,
  buildReencodeFfmpegArgs,
  computeCopyOutputLocation,
  computeReplacementOutputLocation,
  formatReencodeLabel,
  inspectConversionStreams,
  validateReencodeSettings,
} from "../lib/ytdlp-args.ts";
import { BinaryResolver } from "./BinaryResolver.ts";
import { type DownloadEvent, DownloadEvents } from "./DownloadEvents.ts";
import { PreferencesRepository } from "./PreferencesRepository.ts";
import { SystemEncoders } from "./SystemEncoders.ts";

/** Maximum number of downloads running at the same time. */
const MAX_CONCURRENT_DOWNLOADS = DEFAULT_MAX_CONCURRENT_DOWNLOADS;
const PROGRESS_TAIL_BYTES = 8192;

// A local media server may serve the file without accepting HEAD on its root.
// Let yt-dlp try the actual URL in that case.
const localAddresses = new BlockList();
localAddresses.addSubnet("127.0.0.0", 8);
localAddresses.addSubnet("10.0.0.0", 8);
localAddresses.addSubnet("172.16.0.0", 12);
localAddresses.addSubnet("192.168.0.0", 16);
localAddresses.addSubnet("169.254.0.0", 16);
localAddresses.addAddress("::1", "ipv6");
localAddresses.addSubnet("fc00::", 7, "ipv6");
localAddresses.addSubnet("fe80::", 10, "ipv6");

const connectivityProbeUrl = (mediaUrl: string): string | undefined => {
  const parsed = new URL(mediaUrl);
  const hostname = parsed.hostname.replace(/\.$/, "");
  if (/(^|\.)localhost$|\.local$/.test(hostname)) return;
  const address = hostname.startsWith("[") ? hostname.slice(1, -1) : hostname;
  const family = isIP(address);
  if (family && localAddresses.check(address, family === 6 ? "ipv6" : "ipv4")) return;
  if (sourceForUrl(mediaUrl) === "YouTube") return "https://www.youtube.com/generate_204";
  return `${parsed.origin}/`;
};

const readFileTail = async (filePath: string, maxBytes = PROGRESS_TAIL_BYTES): Promise<string> => {
  let handle;
  try {
    handle = await open(filePath, "r");
    const info = await handle.stat();
    if (info.size === 0) return "";
    const length = Math.min(info.size, maxBytes);
    const start = Math.max(0, info.size - length);
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } catch {
    return "";
  } finally {
    await handle?.close().catch(() => undefined);
  }
};

const cleanupPartialFiles = async (paths: ReadonlySet<string>): Promise<void> => {
  for (const destPath of paths) {
    const dir = dirname(destPath);
    const base = basename(destPath);
    await Promise.all([
      rm(`${destPath}.part`, { force: true }).catch(() => undefined),
      rm(`${destPath}.ytdl`, { force: true }).catch(() => undefined),
    ]);
    try {
      const entries = await readdir(dir);
      const fragPrefix = `${base}.part-Frag`;
      const tempPrefix = `${base}.temp.`;
      await Promise.all(
        entries
          .filter((name) => name.startsWith(fragPrefix) || name.startsWith(tempPrefix))
          .map((name) => rm(join(dir, name), { force: true }).catch(() => undefined)),
      );
    } catch {
      // Directory may not exist or be unreadable.
    }
  }
};

const parseOptionalNumber = (raw: string | number | null | undefined): number | undefined => {
  if (raw === undefined || raw === null || raw === "" || raw === "NA") return undefined;
  const parsed = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
};

class ExistingOutput extends Error {
  constructor(
    readonly path: string,
    readonly title: string,
  ) {
    super("Download target already exists");
  }
}

const withExtension = (path: string, ext: string): string => {
  const current = extname(path);
  if (current.toLowerCase() === ext) return path;
  return join(dirname(path), basename(path, current) + ext);
};

const parseBeforeDlLine = (
  payload: string,
): {
  readonly name: string;
  readonly filename?: string;
  readonly playlist?: boolean;
  readonly thumbnail?: string;
  readonly duration?: number;
  readonly totalBytes?: number;
  readonly playlistIndex?: number;
  readonly playlistCount?: number;
} => {
  if (payload.startsWith("{")) {
    const parseJson = (raw: string) => {
      const data = JSON.parse(raw) as {
        title?: unknown;
        filename?: unknown;
        playlist?: unknown;
        thumbnail?: unknown;
        duration?: unknown;
        filesize?: unknown;
        playlistIndex?: unknown;
        playlistCount?: unknown;
      };
      return {
        filename: typeof data.filename === "string" ? data.filename : undefined,
        playlist: data.playlist != null,
        name: typeof data.title === "string" && data.title !== "NA" ? data.title : "",
        thumbnail:
          typeof data.thumbnail === "string" && data.thumbnail !== "NA" && data.thumbnail.length > 0
            ? data.thumbnail
            : undefined,
        duration: parseOptionalNumber(data.duration as string | number | null | undefined),
        totalBytes: parseOptionalNumber(data.filesize as string | number | null | undefined),
        playlistIndex: parseOptionalNumber(
          data.playlistIndex as string | number | null | undefined,
        ),
        playlistCount: parseOptionalNumber(
          data.playlistCount as string | number | null | undefined,
        ),
      };
    };
    try {
      return parseJson(payload);
    } catch {
      // Older yt-dlp builds or un-defaulted %(field)j templates emit unquoted NA for missing values.
      try {
        return parseJson(payload.replace(/(:)\s*NA(?=\s*[,}])/g, "$1null"));
      } catch {
        // Fall through to legacy delimiter parsing below.
      }
    }
  }
  const parts = payload.split("|");
  const totalBytes = parseOptionalNumber(parts.pop());
  const duration = parseOptionalNumber(parts.pop());
  const thumbnailRaw = parts.pop();
  const name = parts.join("|");
  return {
    name,
    thumbnail: thumbnailRaw && thumbnailRaw !== "NA" ? thumbnailRaw : undefined,
    duration,
    totalBytes,
  };
};

type MovedFile = {
  readonly path: string;
  readonly playlistIndex?: number;
  readonly duration?: number;
};

const parseAfterMoveLine = (payload: string): MovedFile | undefined => {
  const trimmed = payload.trim();
  if (!trimmed) return;
  if (trimmed.startsWith("{") || trimmed.startsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed) as string | MovedFile;
      if (typeof parsed === "string") return { path: parsed };
      if (typeof parsed.path !== "string") return;
      const { path, playlistIndex, duration } = parsed;
      return {
        path,
        // This index selects a source entry. The running counter can differ for a reversed range.
        playlistIndex:
          playlistIndex && Number.isSafeInteger(playlistIndex) && playlistIndex > 0
            ? playlistIndex
            : undefined,
        duration: parseOptionalNumber(duration),
      };
    } catch {
      if (trimmed.startsWith("{")) return;
    }
  }
  return { path: trimmed };
};

const STAGE_PREFIXES: ReadonlyArray<readonly [string, string]> = [
  ["[Merger]", "Merging streams"],
  ["[ExtractAudio]", "Extracting audio"],
  ["[VideoConvertor]", "Converting video"],
  ["[VideoRemuxer]", "Remuxing video"],
  ["[EmbedSubtitle]", "Embedding subtitles"],
  ["[EmbedThumbnail]", "Embedding thumbnail"],
  ["[Metadata]", "Embedding metadata"],
  ["[SplitChapters]", "Splitting chapters"],
  ["[ModifyChapters]", "Editing chapters"],
  ["[SponsorBlock]", "Processing SponsorBlock"],
];

const ALREADY_DOWNLOADED_RE = /^\[download\]\s+(.+?)\s+has already been downloaded$/;
const DESTINATION_PATH_RE = /^\[download\]\s+Destination:\s+(.+)$/;

const isDestinationWriteLine = (line: string): boolean =>
  line.startsWith("[download] Destination:") ||
  line.startsWith("[Merger] Merging formats into") ||
  line.startsWith("[ExtractAudio] Destination:") ||
  line.startsWith("[VideoConvertor] Destination:") ||
  line.startsWith("[VideoRemuxer] Remuxing video from");

const parseDownloadStage = (line: string): string | undefined => {
  for (const [prefix, label] of STAGE_PREFIXES) {
    if (line.startsWith(prefix)) return label;
  }
  return undefined;
};

const formatEtaShort = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  return `${m}:${String(rem).padStart(2, "0")}`;
};

export const parseFfmpegProgressBlock = (
  content: string,
  durationSeconds?: number,
): {
  readonly percent?: number;
  readonly fps?: number;
  readonly speed?: number;
  readonly etaSeconds?: number;
  readonly ended: boolean;
} | null => {
  const lines = content.split(/\r?\n/);
  let outTimeUs: number | undefined;
  let fps: number | undefined;
  let speed: number | undefined;
  let ended = false;
  let hasData = false;

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim();
    if (!line) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq);
    const val = line.slice(eq + 1).trim();

    if (key === "progress") {
      if (hasData) break;
      ended = val === "end";
      hasData = true;
      continue;
    }
    if (key === "out_time_us" || key === "out_time_ms") {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 0) {
        outTimeUs = n;
        hasData = true;
      }
    } else if (key === "fps") {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) {
        fps = n;
        hasData = true;
      }
    } else if (key === "speed") {
      const cleaned = val.endsWith("x") ? val.slice(0, -1).trim() : val;
      const n = Number(cleaned);
      if (Number.isFinite(n) && n > 0) {
        speed = n;
        hasData = true;
      }
    }
  }

  if (!hasData || outTimeUs === undefined) return null;
  const outTimeSeconds = outTimeUs / 1_000_000;
  const percent =
    durationSeconds && durationSeconds > 0
      ? Math.min(99, Math.max(0, Math.round((outTimeSeconds / durationSeconds) * 100)))
      : undefined;
  const etaSeconds =
    durationSeconds && durationSeconds > outTimeSeconds && speed && speed > 0
      ? (durationSeconds - outTimeSeconds) / speed
      : undefined;

  return { percent: ended ? 100 : percent, fps, speed, etaSeconds, ended };
};

const formatUnexpectedError = (cause: Cause.Cause<unknown>): string => {
  const errOpt = Cause.findErrorOption(cause);
  if (Option.isSome(errOpt)) {
    const err = errOpt.value;
    if (err instanceof BinaryNotFoundError) {
      return `Missing ${err.binary}. Re-run setup or install it.`;
    }
    if (err instanceof Error && err.message.trim().length > 0) {
      return err.message.trim();
    }
  }
  const pretty = Cause.prettyErrors(cause)[0]?.message?.trim();
  return pretty && pretty.length > 0 ? pretty : "Something went wrong";
};

/** Maps raw yt-dlp stderr to a short, human-readable message. */
export const friendlyDownloadError = (
  raw: string,
  context: "preview" | "exact" | "download" = "download",
): string => {
  const msg = raw.trim();
  if (!msg) return "Something went wrong";
  const t = msg.toLowerCase();
  if (/video unavailable|this video is unavailable|video is no longer available/.test(t)) {
    return "This video is unavailable — it may have been deleted, made private, or blocked in your region.";
  }
  if (/private video/.test(t)) return "This video is private.";
  if (/members[- ]only|join this channel/.test(t)) {
    return "This video is members-only. Sign in with an eligible account via cookies.txt in Advanced settings.";
  }
  if (/drm protected|drm-protected|widevine/.test(t)) {
    return "This media is DRM-protected and cannot be downloaded.";
  }
  if (/premieres in|live event will begin/.test(t)) {
    return "This premiere or livestream has not started yet.";
  }
  if (/please sign in|sign in to confirm|login required|age-restricted|sign in required/.test(t)) {
    return "This content needs sign-in. Add a cookies.txt file in Advanced settings and try again.";
  }
  if (/http error 403|403 forbidden/.test(t)) {
    return "The source blocked this download (403). Try a different Player Client in Advanced settings, or add a cookies.txt file.";
  }
  if (/http error 404|404 not found|http error 410|410 gone/.test(t)) {
    return "This media was not found (404/410). It may have been removed.";
  }
  if (/http error 429|too many requests|rate limit/.test(t)) {
    return "Too many requests — wait a few minutes and try again.";
  }
  if (/unsupported url|no suitable extractor|not a valid url/.test(t)) {
    return "This link isn't supported by yt-dlp. Check the URL and try again.";
  }
  const noFormats = /no (?:video |audio )?formats found|only images are available/.test(t);
  if (noFormats || /format is not available/.test(t)) {
    if (context === "preview" || noFormats) {
      return "yt-dlp couldn't find any playable streams for this link. Check for a yt-dlp update and try again.";
    }
    if (context === "exact") {
      return "The selected streams are unavailable. Open Download options and choose different streams.";
    }
    return "No stream matched your download settings. Open Download options to check the available formats.";
  }
  if (/no such filter.*zscale|zscale.*not found/.test(t)) {
    return "Your FFmpeg build lacks the zscale filter needed for HDR-to-SDR conversion. Enable Keep HDR or install a full FFmpeg build.";
  }
  if (/unknown encoder/.test(t)) {
    return "Your FFmpeg build doesn't support the selected encoder. Choose CPU or a supported hardware encoder in Encoding settings.";
  }
  if (/dolby vision profile 5/.test(t)) {
    return "Dolby Vision profile 5 cannot be tone-mapped cleanly with zscale. Enable Keep HDR to preserve the original stream.";
  }
  if (
    /does not support .* (?:audio|video)|could not find tag for codec|only .* are supported in/.test(
      t,
    )
  ) {
    return msg;
  }
  if (/no space left on device|disk quota exceeded|\b(enospc|edquot)\b/.test(t)) {
    return "No space left on the destination disk.";
  }
  if (/ebusy|resource busy|being used by another process/.test(t)) {
    return "The output file is in use by another app. Close it and retry.";
  }
  if (/file name too long|enametoolong/.test(t)) {
    return "The output filename is too long for this folder. Choose a shorter path or restrict filenames.";
  }
  if (/permission denied|access is denied|\b(eperm|eacces)\b/.test(t)) {
    return "Permission denied writing to the download folder. Choose a different folder in Settings.";
  }
  if (
    /urlopen error|timed out|\btimeout\b|connection (reset|refused|aborted)|name or service not known|temporary failure in name resolution|network is unreachable|getaddrinfo|econnreset|etimedout|enotfound/.test(
      t,
    )
  ) {
    return "No internet connection, or the source is unreachable. Check your connection and try again.";
  }
  if (/ffmpeg|post-processing failed|postprocessing/.test(t)) {
    return "Conversion failed (FFmpeg). Try a different container/codec, or turn off encoding in Options.";
  }
  return msg;
};

export class DownloadManager extends Context.Service<
  DownloadManager,
  {
    readonly startDownload: (
      url: string,
      options?: {
        readonly overwrite?: boolean;
        readonly saveAsPath?: string;
        readonly playlistItems?: string;
        readonly overrides?: DownloadOverrides;
      },
    ) => Effect.Effect<string>;
    readonly probeUrl?: (
      url: string,
      options?: { readonly playlistStart?: number; readonly playlistEnd?: number },
    ) => Effect.Effect<MediaProbeResult, Error>;
    readonly resetDownloadArchive: Effect.Effect<void, Error>;
    readonly cancelDownload: (id: string) => Effect.Effect<void>;
    readonly pauseDownload: (id: string) => Effect.Effect<void>;
    readonly resumeDownload: (id: string) => Effect.Effect<void>;
    readonly activeCount: Effect.Effect<number>;
    readonly cleanupStaleStaging: Effect.Effect<void>;
    readonly beginBinaryUpdate: (
      binary: "yt-dlp" | "ffmpeg",
    ) => Effect.Effect<"started" | "downloads-active" | "already-updating">;
    readonly endBinaryUpdate: Effect.Effect<void>;
  }
>()("grabbr/desktop/DownloadManager") {
  static readonly makeLayer = (options?: {
    readonly checkOnline?: (probeUrl: string) => Effect.Effect<boolean>;
    readonly pauseViaInterrupt?: boolean;
    readonly stagingRegistryPath?: string;
    readonly downloadArchivePath?: string;
  }) =>
    Layer.effect(
      DownloadManager,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const binaries = yield* BinaryResolver;
        const preferencesRepo = yield* PreferencesRepository;
        const events = yield* DownloadEvents;
        const maybeEncoders = yield* Effect.serviceOption(SystemEncoders);
        const activeDownloads = yield* FiberMap.make<string, void, never>();
        const semaphore = yield* Semaphore.make(MAX_CONCURRENT_DOWNLOADS);
        const operationGate = yield* Semaphore.make(1);
        const archiveGate = yield* Semaphore.make(1);
        const handles = new Map<string, ChildProcessSpawner.ChildProcessHandle>();
        const pausedIds = new Set<string>();
        const partialPathsById = new Map<string, Set<string>>();
        const stagingDirsById = new Map<string, string>();
        const stagingHomeById = new Map<string, string>();
        const stagingRegistryPath = options?.stagingRegistryPath;
        const downloadArchivePath = options?.downloadArchivePath;
        let registryChain: Promise<void> = Promise.resolve();
        const persistStagingRoots = (): Promise<void> => {
          if (!stagingRegistryPath) return Promise.resolve();
          registryChain = registryChain
            .then(() => writeStagingRegistry(stagingRegistryPath, [...stagingHomeById.values()]))
            .catch(() => undefined);
          return registryChain;
        };
        // Pause gates hold downloads that are paused *before* their process
        // spawns (still queued on the semaphore). Resuming completes the gate.
        const pauseGates = new Map<string, Deferred.Deferred<void>>();
        const queuedIds = new Set<string>();
        // Windows has no SIGSTOP: pause there interrupts the process
        // gracefully (yt-dlp keeps its .part file) and resume respawns it
        // with the same url/prefs snapshot, continuing from the partial file.
        const pauseViaInterrupt = options?.pauseViaInterrupt ?? false;
        type JobSpec = {
          readonly url: string;
          readonly prefs: Preferences;
          readonly overwrite?: boolean;
          readonly replacePath?: string;
          readonly outputTemplate?: string;
          readonly playlistItems?: string;
          readonly clipLabel?: string;
          readonly stagingDir: string;
          readonly stagingHomeDir: string;
          readonly hasExactFormat?: boolean;
        };
        const jobSpecs = new Map<string, JobSpec>();
        const pausedJobs = new Map<string, JobSpec>();
        const pendingPauseJobs = new Map<string, JobSpec>();
        let binaryUpdateInProgress: "yt-dlp" | "ffmpeg" | null = null;

        const rawCheckOnline =
          options?.checkOnline ??
          ((probeUrl: string) =>
            Effect.promise(async () => {
              try {
                // HEAD avoids downloading full HTML pages (e.g. Instagram homepage).
                await fetch(probeUrl, { method: "HEAD", signal: AbortSignal.timeout(5000) });
                return true;
              } catch {
                return false;
              }
            }));
        // Share pending probes too, but let failed checks expire quickly for retries.
        const onlineCache = yield* Cache.makeWith(
          (probeUrl: string) =>
            rawCheckOnline(probeUrl).pipe(
              Effect.catch(() => Effect.succeed(false)),
              Effect.timeoutOrElse({ duration: "6 seconds", orElse: () => Effect.succeed(false) }),
            ),
          {
            capacity: 128,
            timeToLive: (exit) =>
              Exit.isSuccess(exit) ? (exit.value ? "30 seconds" : "3 seconds") : 0,
          },
        );

        const awaitPauseGate = (id: string) =>
          Effect.gen(function* () {
            const gate = pauseGates.get(id);
            if (gate) yield* Deferred.await(gate);
          });

        const resolveNodeRuntime = (
          jsRuntime: string,
        ): { readonly nodePath?: string; readonly env?: Record<string, string> } => {
          if (jsRuntime !== JsRuntimesEnum.NODE) return {};
          if (process.versions["electron"]) {
            return {
              nodePath: process.execPath,
              env: { ELECTRON_RUN_AS_NODE: "1" },
            };
          }
          return {};
        };

        const signalProcess = (id: string, signal: "SIGSTOP" | "SIGCONT") =>
          Effect.sync(() => {
            const handle = handles.get(id);
            if (!handle || process.platform === "win32") return false;
            const pid = Number(handle.pid);
            if (!Number.isInteger(pid) || pid <= 0) return false;
            try {
              process.kill(-pid, signal);
              return true;
            } catch {
              try {
                process.kill(pid, signal);
                return true;
              } catch {
                return false;
              }
            }
          });

        const forkProgressPoller = (
          id: string,
          progressFile: string,
          labelPrefix: string,
          durationRef: Ref.Ref<number | undefined>,
          shouldEmit: () => Effect.Effect<boolean>,
        ) =>
          Effect.forkScoped(
            Effect.gen(function* () {
              let lastSent = "";
              yield* Effect.forever(
                Effect.gen(function* () {
                  yield* Effect.sleep("500 millis");
                  if (!(yield* shouldEmit())) return;
                  const content = yield* Effect.promise(() => readFileTail(progressFile));
                  if (!content) return;
                  const duration = yield* Ref.get(durationRef);
                  const parsed = parseFfmpegProgressBlock(content, duration);
                  if (!parsed) return;
                  const parts: string[] = [labelPrefix];
                  if (parsed.percent !== undefined) parts.push(`${parsed.percent}%`);
                  if (parsed.speed !== undefined) parts.push(`${parsed.speed.toFixed(2)}x`);
                  if (parsed.fps !== undefined) parts.push(`${Math.round(parsed.fps)} fps`);
                  if (!parsed.ended && parsed.etaSeconds !== undefined) {
                    parts.push(`${formatEtaShort(parsed.etaSeconds)} left`);
                  }
                  const label = parts.join(" · ");
                  if (label === lastSent) return;
                  lastSent = label;
                  yield* events.publish({
                    _tag: "DownloadStage",
                    id,
                    stage: label,
                    percent: parsed.percent,
                  });
                }),
              );
            }),
          );

        const hasZscaleFilter = (ffmpegPath: string) =>
          Effect.gen(function* () {
            if (Option.isSome(maybeEncoders) && maybeEncoders.value.detectCapabilities) {
              const caps = yield* maybeEncoders.value
                .detectCapabilities(ffmpegPath)
                .pipe(Effect.option);
              if (Option.isSome(caps)) return caps.value;
            }
            const probe = yield* Effect.scoped(
              Effect.gen(function* () {
                const h = yield* spawner.spawn(
                  ChildProcess.make(ffmpegPath, ["-hide_banner", "-filters"], {
                    windowsHide: true,
                    stderr: "ignore",
                  }),
                );
                const [out, code] = yield* Effect.all(
                  [h.stdout.pipe(Stream.decodeText(), Stream.mkString), h.exitCode],
                  { concurrency: "unbounded" },
                );
                return { ok: code === ChildProcessSpawner.ExitCode(0), out };
              }),
            ).pipe(
              Effect.timeout("5 seconds"),
              Effect.orElseSucceed(() => ({ ok: false, out: "" })),
            );
            return {
              encoders: [],
              availableVideoCodecs: [],
              hasZscale: probe.ok ? /\bzscale\b/.test(probe.out) : true,
              vaapiDevice: undefined,
            };
          });

        // Ensure paused downloads are woken and terminated before shutdown.
        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            for (const id of pausedIds) {
              pausedIds.delete(id);
              yield* signalProcess(id, "SIGCONT");
            }
            yield* FiberMap.clear(activeDownloads).pipe(Effect.ignore);
          }),
        );

        const runDownload = Effect.fn("DownloadManager.runDownload")(function* (
          id: string,
          job: JobSpec,
        ) {
          const {
            url,
            prefs,
            overwrite = false,
            outputTemplate,
            playlistItems,
            stagingDir,
            stagingHomeDir,
            clipLabel,
            hasExactFormat = false,
          } = job;
          queuedIds.add(id);
          jobSpecs.set(id, job);
          const source = sourceForUrl(url);
          const nameRef = yield* Ref.make("");
          const movedFiles = new Map<string, MovedFile>();
          const { forceOverwrites, noForceOverwrites } = prefs.base.filesystem;
          // A retry can see new metadata or different global defaults. Replace
          // authorizes only the destination shown in the confirmation dialog.
          const canReplace = (dest: string) =>
            job.replacePath
              ? resolve(dest) === job.replacePath
              : overwrite || Boolean(!outputTemplate && forceOverwrites && !noForceOverwrites);
          const output = createOutputStaging(stagingDir, stagingHomeDir, canReplace);
          const { videoFormat, postProcessing } = prefs.video.custom;
          const targetContainer =
            postProcessing.recodeVideo ??
            postProcessing.remuxVideo ??
            videoFormat.mergeOutputFormat;
          const targetExt = "." + targetContainer;
          const audioFormat = prefs.audio.custom.postProcessing.audioFormat;
          const audioExt =
            audioFormat === "best"
              ? undefined
              : audioFormat === "alac"
                ? ".m4a"
                : audioFormat === "vorbis"
                  ? ".ogg"
                  : "." + audioFormat;
          const expectedExt = prefs.type === "video" ? targetExt : audioExt;
          const firstErrorRef = yield* Ref.make("");
          const errorBufferRef = yield* Ref.make("");
          const lastStderrRef = yield* Ref.make("");
          const startedRef = yield* Ref.make(false);
          const stageActiveRef = yield* Ref.make(false);
          const durationRef = yield* Ref.make<number | undefined>(undefined);
          const playlistCountRef = yield* Ref.make<number | undefined>(undefined);
          const playlistIndexRef = yield* Ref.make<number | undefined>(undefined);
          const partialPaths = partialPathsById.get(id) ?? new Set<string>();
          partialPathsById.set(id, partialPaths);
          const reencodeEnabled =
            prefs.type === "video" && prefs.video.custom.postProcessing.postProcessorArgs.enabled;
          const convertHdr = reencodeEnabled && postProcessing.postProcessorArgs.keepHdr === false;
          const needsConversion = (path: string) =>
            prefs.type === "video" &&
            (reencodeEnabled || extname(path).toLowerCase() !== targetExt);
          const reencodeLabel = reencodeEnabled ? formatReencodeLabel(prefs) : undefined;
          const progressFile = reencodeEnabled
            ? join(stagingDir, `grabbr-ffprog-${id}.txt`)
            : undefined;
          const alreadyDownloadedPaths = new Set<string>();
          let skippedArchived = false;
          let reachedLimit = false;
          const observePlaylistMessage = (line: string) => {
            if (
              line.startsWith("[download]") &&
              line.endsWith("has already been recorded in the archive")
            ) {
              skippedArchived = true;
            }
            if (
              line.startsWith("[info]") &&
              /stopping due to --(max-downloads|break-on-existing)$/.test(line)
            ) {
              reachedLimit = true;
              return true;
            }
            return false;
          };
          let wroteDestination = false;
          let downloadedAnyBytes = false;
          let lastPublishedBytes = -1;
          let lastPublishedTotal: number | undefined;
          let lastPublishedAt = 0;
          // Audio+video downloads report progress per stream; aggregate
          // completed streams so the bar never jumps backwards.
          let streamBaseBytes = 0;
          let lastStreamBytes = 0;
          let lastStreamCompleted = false;

          // A subscriber can cancel the job as soon as it receives the result,
          // before publish returns. Commit the terminal state and event together.
          let finished = false;
          let retainStaging = false;
          const publishResult = (
            event: Extract<
              DownloadEvent,
              { _tag: "DownloadComplete" | "DownloadExists" | "DownloadError" }
            >,
          ) =>
            Effect.uninterruptible(
              Effect.gen(function* () {
                if (finished) return;
                if (event._tag === "DownloadError" && output.inputs.size) {
                  // Completed inputs still in staging must survive conversion failures.
                  const restored = yield* Effect.tryPromise(() => output.publishExtras(true)).pipe(
                    Effect.result,
                  );
                  if (restored._tag === "Failure") {
                    // A file may occupy a playlist's destination directory. Move
                    // the private folder intact, outside routine staging cleanup.
                    const recovery = join(stagingHomeDir, `Grabbr recovery ${id}`);
                    const moved = yield* Effect.tryPromise(() =>
                      renameWithRetry(output.readyDir, recovery),
                    ).pipe(Effect.result);
                    retainStaging = moved._tag === "Failure";
                    const location = retainStaging ? output.readyDir : recovery;
                    yield* Effect.logError("Could not restore files to the requested folder", {
                      id,
                      location,
                      error: restored.failure,
                    });
                    event = {
                      ...event,
                      msg: `${event.msg} Check ${location} for recovered files.`,
                    };
                  }
                }
                finished = true;
                yield* events.publish(event);
              }),
            );
          const spawnAndConsume = Effect.gen(function* () {
            queuedIds.delete(id);
            const resolvedBinaries = yield* binaries.paths;
            const nodeRuntime = resolveNodeRuntime(prefs.base.general.jsRuntimes);
            yield* Effect.promise(() => persistStagingRoots());
            const args = buildDownloadArgs(url, prefs, resolvedBinaries.ffmpeg, {
              nodePath: nodeRuntime.nodePath,
              overwrite,
              outputTemplate,
              homeDir: output.readyDir,
              tempDir: stagingDir,
              playlistItems,
              clipLabel,
              deferReencode: reencodeEnabled,
              archivePath: downloadArchivePath,
              hasExactFormat,
            });
            const commitArchive = yield* archiveGate.withPermit(
              Effect.tryPromise(() => stageDownloadArchive(args, stagingDir)).pipe(
                Effect.uninterruptible,
              ),
            );

            yield* Effect.logInfo("Starting yt-dlp download", { id, source });
            yield* events.publish({ _tag: "DownloadInit", id, url, source });

            const handle = yield* spawner.spawn(
              ChildProcess.make(resolvedBinaries.ytDlp, args, {
                windowsHide: true,
                forceKillAfter: "2 seconds",
                ...(nodeRuntime.env ? { extendEnv: true, env: nodeRuntime.env } : {}),
              }),
            );
            handles.set(id, handle);
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                if (handles.get(id) === handle) {
                  handles.delete(id);
                }
                pausedIds.delete(id);
              }),
            );

            const publishProgress = (line: string) =>
              Effect.gen(function* () {
                const [downloadedRaw, totalRaw, speedRaw, etaRaw, status] = line
                  .slice("progress:".length)
                  .split("|");
                const downloadedBytes = parseOptionalNumber(downloadedRaw);
                if (downloadedBytes === undefined) return;
                if (downloadedBytes > 0) {
                  downloadedAnyBytes = true;
                }
                const reportedTotal = parseOptionalNumber(totalRaw);

                const now = performance.now();
                // An estimated size can be reached before the last fragment. Fall
                // back to the byte counters only for progress lines without status.
                const hasStatus = status === "downloading" || status === "finished";
                const rawCompleted =
                  status === "finished" ||
                  (!hasStatus && reportedTotal !== undefined && downloadedBytes >= reportedTotal);
                // A stale estimate would pin the UI at 100% and hide the transfer speed.
                const totalBytesEstimate = rawCompleted
                  ? downloadedBytes
                  : reportedTotal !== undefined && reportedTotal >= downloadedBytes
                    ? reportedTotal
                    : undefined;
                // Each finished event closes one track. External downloaders
                // such as curl may emit no intermediate updates at all.
                if (lastStreamCompleted && (hasStatus || downloadedBytes < lastStreamBytes)) {
                  streamBaseBytes += lastStreamBytes;
                  lastPublishedBytes = -1;
                  lastPublishedAt = 0;
                }
                lastStreamBytes = downloadedBytes;
                lastStreamCompleted = rawCompleted;
                const aggregatedBytes = streamBaseBytes + downloadedBytes;
                const aggregatedTotal =
                  totalBytesEstimate !== undefined
                    ? streamBaseBytes + totalBytesEstimate
                    : undefined;
                // yt-dlp can report the final bytes as both downloading and finished.
                if (
                  rawCompleted &&
                  aggregatedBytes === lastPublishedBytes &&
                  aggregatedTotal === lastPublishedTotal
                )
                  return;
                // Fast links can cross the byte threshold hundreds of times per second.
                // Limit intermediate UI updates to 10 Hz, preserving the first and final values.
                const elapsed = now - lastPublishedAt;
                const advanced = aggregatedBytes - lastPublishedBytes >= 262_144;
                if (!rawCompleted && lastPublishedBytes >= 0 && elapsed < (advanced ? 100 : 500))
                  return;
                lastPublishedBytes = aggregatedBytes;
                lastPublishedTotal = aggregatedTotal;
                lastPublishedAt = now;

                if (yield* Ref.get(stageActiveRef)) {
                  yield* Ref.set(stageActiveRef, false);
                  yield* events.publish({ _tag: "DownloadStage", id, stage: "" });
                }

                yield* events.publish({
                  _tag: "DownloadProgress",
                  id,
                  downloadedBytes: aggregatedBytes,
                  totalBytesEstimate: aggregatedTotal,
                  speed: parseOptionalNumber(speedRaw),
                  eta: parseOptionalNumber(etaRaw),
                  playlistIndex: yield* Ref.get(playlistIndexRef),
                  playlistCount: yield* Ref.get(playlistCountRef),
                });
              });

            // Depending on the yt-dlp version and flags, status lines can use either stream.
            const handleStatusLine = (line: string) =>
              Effect.gen(function* () {
                const dest = DESTINATION_PATH_RE.exec(line)?.[1];
                if (dest) partialPaths.add(resolve(dest.trim()));
                const existing = ALREADY_DOWNLOADED_RE.exec(line)?.[1];
                if (existing) alreadyDownloadedPaths.add(resolve(existing.trim()));
                else if (isDestinationWriteLine(line)) wroteDestination = true;

                const stage = parseDownloadStage(line);
                if (stage) {
                  yield* Ref.set(stageActiveRef, true);
                  yield* events.publish({ _tag: "DownloadStage", id, stage });
                  return true;
                }
                if (dest && (yield* Ref.get(stageActiveRef))) {
                  yield* Ref.set(stageActiveRef, false);
                  yield* events.publish({ _tag: "DownloadStage", id, stage: "" });
                }
                return line.startsWith("[download]");
              });

            const consumeStdout = handle.stdout.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.map((line) => line.trim()),
              Stream.filter((line) => line.length > 0),
              Stream.runForEach((line) =>
                Effect.gen(function* () {
                  if (observePlaylistMessage(line)) return;
                  if (line.startsWith("before_dl:")) {
                    const meta = parseBeforeDlLine(line.slice("before_dl:".length));
                    if (meta.playlistCount !== undefined) {
                      yield* Ref.set(playlistCountRef, meta.playlistCount);
                    }
                    if (meta.playlistIndex !== undefined) {
                      const previousIndex = yield* Ref.get(playlistIndexRef);
                      yield* Ref.set(playlistIndexRef, meta.playlistIndex);
                      if (previousIndex !== undefined && previousIndex !== meta.playlistIndex) {
                        streamBaseBytes = 0;
                        lastStreamBytes = 0;
                        lastStreamCompleted = false;
                        lastPublishedBytes = -1;
                        lastPublishedAt = 0;
                      }
                    }
                    yield* Ref.set(durationRef, meta.duration);
                    const alreadyStarted = yield* Ref.get(startedRef);
                    if (!alreadyStarted) {
                      // Detect single-file conflicts before transferring a large file.
                      // The exclusive publish still guards against concurrent jobs.
                      if (
                        expectedExt &&
                        meta.filename &&
                        !meta.playlist &&
                        meta.playlistIndex === undefined &&
                        meta.playlistCount === undefined &&
                        !isPlaylistUrl(url) &&
                        isPathInsideDir(output.readyDir, meta.filename)
                      ) {
                        const dest = withExtension(output.destination(meta.filename), expectedExt);
                        if (!canReplace(dest) && existsSync(dest))
                          return yield* Effect.fail(new ExistingOutput(dest, meta.name));
                      }
                      yield* Ref.set(startedRef, true);
                      yield* Ref.set(nameRef, meta.name);
                      yield* events.publish({
                        _tag: "DownloadStart",
                        id,
                        name: meta.name,
                        thumbnail: meta.thumbnail,
                        duration: meta.duration,
                        totalBytes: meta.totalBytes,
                        source,
                        isPlaylist: (meta.playlistCount ?? 0) > 1,
                        playlistIndex: meta.playlistIndex,
                        playlistCount: meta.playlistCount,
                      });
                    } else if (
                      meta.playlistIndex !== undefined &&
                      meta.playlistCount !== undefined
                    ) {
                      yield* events.publish({
                        _tag: "DownloadStart",
                        id,
                        name: yield* Ref.get(nameRef),
                        duration: meta.duration,
                        totalBytes: meta.totalBytes,
                        source,
                        isPlaylist: meta.playlistCount > 1,
                        playlistIndex: meta.playlistIndex,
                        playlistCount: meta.playlistCount,
                      });
                    }
                  } else if (line.startsWith("after_move:")) {
                    const file = parseAfterMoveLine(line.slice("after_move:".length));
                    if (!file?.path) return;
                    const convert = needsConversion(file.path);
                    if (isPathInsideDir(output.readyDir, file.path))
                      output.inputs.add(resolve(file.path));
                    const path = convert
                      ? file.path
                      : yield* Effect.tryPromise({
                          try: () => output.publish(file.path),
                          catch: (error) => error,
                        }).pipe(Effect.uninterruptible);
                    movedFiles.set(path, { ...file, path });
                  } else if (line.startsWith("progress:")) {
                    yield* publishProgress(line);
                  } else {
                    yield* handleStatusLine(line);
                  }
                }),
              ),
            );

            const consumeStderr = handle.stderr.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.map((line) => line.trim()),
              Stream.filter((line) => line.length > 0),
              Stream.runForEach((line) =>
                Effect.gen(function* () {
                  if (observePlaylistMessage(line)) return;
                  if (yield* handleStatusLine(line)) return;
                  // An individual client may skip formats even on a successful download.
                  // Keep its warning out of any surrounding error message.
                  if (line.startsWith("WARNING:")) {
                    yield* Effect.logWarning(`yt-dlp stderr [${id}]: ${line}`);
                    if (!(yield* Ref.get(firstErrorRef))) yield* Ref.set(lastStderrRef, line);
                    return;
                  }
                  yield* Effect.logError(`yt-dlp stderr [${id}]: ${line}`);
                  if (line.startsWith("ERROR:")) {
                    const existingFirst = yield* Ref.get(firstErrorRef);
                    if (!existingFirst) {
                      yield* Ref.set(firstErrorRef, line);
                    }
                    yield* Ref.set(errorBufferRef, line);
                    yield* Ref.set(lastStderrRef, line);
                  } else {
                    const buf = yield* Ref.get(errorBufferRef);
                    if (buf) {
                      const next = `${buf} ${line}`;
                      if (next.length <= 2048) {
                        yield* Ref.set(errorBufferRef, next);
                      }
                    } else {
                      yield* Ref.set(lastStderrRef, line);
                    }
                  }
                }),
              ),
            );

            const [, , exitCode] = yield* Effect.all(
              [consumeStdout, consumeStderr, handle.exitCode],
              {
                concurrency: "unbounded",
              },
            );

            if (handles.get(id) === handle) {
              handles.delete(id);
            }

            // Restarting yt-dlp after this point could replay a completed playlist.
            jobSpecs.delete(id);
            const name = yield* Ref.get(nameRef);
            const filePaths = [...movedFiles.keys()];
            const filePath = filePaths[0] ?? "";
            const playlistCount = yield* Ref.get(playlistCountRef);

            // yt-dlp exits with 101 on deliberate early stops and other cancellations.
            // Only accept a reported playlist limit, never an unrelated process failure.
            const stoppedAtLimit =
              exitCode === ChildProcessSpawner.ExitCode(101) &&
              reachedLimit &&
              !(yield* Ref.get(firstErrorRef));
            if (exitCode === ChildProcessSpawner.ExitCode(0) || stoppedAtLimit) {
              if (!filePaths.length && (skippedArchived || !(yield* Ref.get(startedRef)))) {
                yield* publishResult({
                  _tag: "DownloadComplete",
                  id,
                  filePath: "",
                  name: skippedArchived
                    ? "Skipped · Already in download archive"
                    : "Skipped · No matching items",
                });
                return;
              }
              const alreadyExists =
                filePaths.length === 1 &&
                filePath.length > 0 &&
                (output.conflicts.has(filePath) ||
                  (!canReplace(output.destination(filePath)) &&
                    alreadyDownloadedPaths.has(resolve(filePath)) &&
                    !wroteDestination &&
                    !downloadedAnyBytes));
              if (alreadyExists) {
                yield* Effect.logInfo(`Download target already exists: ${filePath}`);
                yield* publishResult({
                  _tag: "DownloadExists",
                  id,
                  name,
                  filePath,
                  url,
                  playlistItem: movedFiles.get(filePath)?.playlistIndex,
                });
                return;
              }

              const keepOriginal = postProcessing.keepVideo && !postProcessing.noKeepVideo;
              let finalFilePath = output.destination(filePath);
              let conflicts = output.conflicts.size;
              // A playlist can contain both new downloads and previously saved files.
              // Never modify or remove a file yt-dlp explicitly skipped.
              const toConvert = filePaths.filter(
                (path) =>
                  (canReplace(output.destination(path)) ||
                    !alreadyDownloadedPaths.has(resolve(path))) &&
                  needsConversion(path),
              );
              if (reencodeEnabled && filePaths.length === 0) {
                yield* publishResult({
                  _tag: "DownloadError",
                  id,
                  name,
                  msg: "Could not locate the downloaded file for re-encoding.",
                });
                return;
              }

              if (toConvert.length > 0) {
                const caps =
                  convertHdr ||
                  (reencodeEnabled && postProcessing.postProcessorArgs.encoder === "vaapi")
                    ? yield* hasZscaleFilter(resolvedBinaries.ffmpeg)
                    : undefined;
                for (const [idx, currentPath] of toConvert.entries()) {
                  const ext = extname(currentPath);
                  if (!ext || !existsSync(currentPath)) {
                    yield* publishResult({
                      _tag: "DownloadError",
                      id,
                      name,
                      msg: `Cannot convert missing or extensionless file: ${basename(currentPath)}`,
                    });
                    return;
                  }
                  const sourceDestination = output.destination(currentPath);
                  const targetPath = withExtension(sourceDestination, targetExt);
                  if (currentPath === filePath) finalFilePath = targetPath;
                  const replace = canReplace(targetPath) || currentPath === targetPath;
                  const file = movedFiles.get(currentPath);
                  const reportConflict = publishResult({
                    _tag: "DownloadExists",
                    id,
                    name,
                    filePath: targetPath,
                    url,
                    playlistItem: file?.playlistIndex,
                  });
                  // A Replace or Keep Both prompt controls one path. For a batch, keep
                  // the existing file and finish the remaining entries without replaying the list.
                  if (!replace && existsSync(targetPath)) {
                    if (filePaths.length === 1) {
                      yield* reportConflict;
                      return;
                    }
                    conflicts++;
                    continue;
                  }
                  yield* Ref.set(durationRef, file?.duration);
                  const probeRes = yield* Effect.scoped(
                    Effect.gen(function* () {
                      const pHandle = yield* spawner.spawn(
                        ChildProcess.make(
                          resolvedBinaries.ffprobe,
                          [
                            "-v",
                            "error",
                            "-show_entries",
                            "stream=index,codec_type,codec_name,color_transfer,color_primaries,color_space:stream_disposition=attached_pic:stream_side_data=dv_profile",
                            "-of",
                            "json",
                            currentPath,
                          ],
                          { windowsHide: true, stderr: "ignore" },
                        ),
                      );
                      const [out, code] = yield* Effect.all(
                        [
                          pHandle.stdout.pipe(Stream.decodeText(), Stream.mkString),
                          pHandle.exitCode,
                        ],
                        { concurrency: "unbounded" },
                      );
                      if (code !== ChildProcessSpawner.ExitCode(0)) return undefined;
                      return yield* Effect.try(() =>
                        inspectConversionStreams(out, targetContainer),
                      );
                    }),
                  ).pipe(Effect.orElseSucceed(() => undefined));
                  if (!probeRes) {
                    yield* publishResult({
                      _tag: "DownloadError",
                      id,
                      name,
                      msg: "Failed to inspect downloaded video streams with ffprobe. The original file was kept.",
                    });
                    return;
                  }
                  const isHdr = convertHdr && probeRes.videos.some((v) => v.hdr);
                  const unsupportedDolbyVision =
                    convertHdr && probeRes.videos.some((v) => v.dolbyVisionP5);
                  if (unsupportedDolbyVision || (isHdr && !caps?.hasZscale)) {
                    yield* publishResult({
                      _tag: "DownloadError",
                      id,
                      name,
                      msg: friendlyDownloadError(
                        unsupportedDolbyVision
                          ? "Dolby Vision profile 5 is not supported"
                          : "No such filter: 'zscale'",
                      ),
                    });
                    return;
                  }

                  const tempDir =
                    stagingDir && stagingHomeDir && isPathInsideDir(stagingHomeDir, currentPath)
                      ? stagingDir
                      : dirname(currentPath);
                  if (tempDir === stagingDir) {
                    yield* Effect.tryPromise(() => mkdir(tempDir, { recursive: true }));
                  }
                  const tempOut = join(tempDir, `.grabbr-enc-${id}-${idx}${targetExt}`);
                  yield* Effect.addFinalizer(() =>
                    Effect.promise(() => rm(tempOut, { force: true }).catch(() => undefined)),
                  );

                  const transcode =
                    probeRes.videos.some((v) => v.transcode) || probeRes.transcodeAudio.length > 0;
                  const suffix = toConvert.length > 1 ? ` (${idx + 1}/${toConvert.length})` : "";
                  const stage = reencodeEnabled
                    ? `${reencodeLabel}${isHdr ? " · HDR→SDR" : ""}${suffix}`
                    : `${transcode ? "Converting" : "Remuxing"} to ${targetContainer.toUpperCase()}${suffix}`;
                  yield* Ref.set(stageActiveRef, true);
                  yield* events.publish({ _tag: "DownloadStage", id, stage });

                  const common = {
                    inputPath: currentPath,
                    outputPath: tempOut,
                    streams: probeRes,
                    progressFile,
                  };
                  const ffArgs = reencodeEnabled
                    ? buildReencodeFfmpegArgs(postProcessing.postProcessorArgs, {
                        ...common,
                        containerFormat: targetContainer,
                        vaapiDevice: caps?.vaapiDevice,
                      })
                    : buildContainerRemuxFfmpegArgs({ ...common, targetContainer });
                  const runFfmpeg = (args: string[]) =>
                    Effect.scoped(
                      Effect.gen(function* () {
                        const fHandle = yield* spawner.spawn(
                          ChildProcess.make(resolvedBinaries.ffmpeg, args, {
                            windowsHide: true,
                            forceKillAfter: "2 seconds",
                            stdout: "ignore",
                          }),
                        );
                        handles.set(id, fHandle);
                        yield* Effect.addFinalizer(() =>
                          Effect.sync(() => {
                            if (handles.get(id) === fHandle) handles.delete(id);
                          }),
                        );
                        const [errOut, code] = yield* Effect.all(
                          [
                            fHandle.stderr.pipe(Stream.decodeText(), Stream.mkString),
                            fHandle.exitCode,
                          ],
                          { concurrency: "unbounded" },
                        );
                        return {
                          ok: code === ChildProcessSpawner.ExitCode(0),
                          stderr: errOut.trim(),
                        };
                      }),
                    );
                  const covers = buildCoverExtraction(common);
                  if (covers) {
                    for (const path of covers.paths) {
                      yield* Effect.addFinalizer(() =>
                        Effect.promise(() => rm(path, { force: true }).catch(() => undefined)),
                      );
                    }
                    const extracted = yield* runFfmpeg(covers.args);
                    if (!extracted.ok) {
                      yield* publishResult({
                        _tag: "DownloadError",
                        id,
                        name,
                        msg: "Could not preserve the cover art. The original file was kept.",
                      });
                      return;
                    }
                  }
                  const localPoll = progressFile
                    ? yield* forkProgressPoller(id, progressFile, stage, durationRef, () =>
                        Effect.succeed(true),
                      )
                    : undefined;

                  const ffResult = yield* runFfmpeg(ffArgs).pipe(
                    Effect.ensuring(localPoll ? Fiber.interrupt(localPoll) : Effect.void),
                  );
                  if (!ffResult.ok) {
                    yield* publishResult({
                      _tag: "DownloadError",
                      id,
                      name,
                      msg: friendlyDownloadError(ffResult.stderr || "FFmpeg conversion failed"),
                    });
                    return;
                  }

                  const move = yield* Effect.tryPromise({
                    try: async () => {
                      await mkdir(dirname(targetPath), { recursive: true });
                      if (keepOriginal && targetPath === sourceDestination) {
                        const original = join(
                          dirname(sourceDestination),
                          `${basename(sourceDestination, ext)}.original${ext}`,
                        );
                        await publishOriginal(currentPath, original);
                      }
                      if (replace) await renameWithRetry(tempOut, targetPath);
                      else await publishExclusive(tempOut, targetPath);
                      if (
                        (!keepOriginal || targetPath === sourceDestination) &&
                        currentPath !== targetPath
                      ) {
                        await rm(currentPath, { force: true }).catch(() => undefined);
                      }
                    },
                    catch: (error) => error as NodeJS.ErrnoException,
                  }).pipe(Effect.uninterruptible, Effect.result);
                  if (move._tag === "Failure") {
                    if (!replace && move.failure.code === "EEXIST") {
                      if (filePaths.length > 1) {
                        conflicts++;
                        continue;
                      }
                      yield* reportConflict;
                    } else {
                      yield* publishResult({
                        _tag: "DownloadError",
                        id,
                        name,
                        msg: friendlyDownloadError(move.failure.message),
                      });
                    }
                    return;
                  }
                }
              }

              yield* Effect.tryPromise(() => output.publishExtras(Boolean(keepOriginal))).pipe(
                Effect.uninterruptible,
              );
              if (commitArchive && !conflicts) {
                yield* archiveGate
                  .withPermit(Effect.tryPromise(commitArchive))
                  .pipe(Effect.uninterruptible);
              }
              yield* Effect.logInfo(`Download completed: ${name}`);
              yield* publishResult({
                _tag: "DownloadComplete",
                id,
                name: conflicts
                  ? `${name} · ${conflicts} existing file${conflicts === 1 ? "" : "s"} kept`
                  : name,
                filePath: finalFilePath,
                playlistCount: filePaths.length > 1 || playlistCount ? filePaths.length : undefined,
              });
            } else {
              const stderrLine = yield* Ref.get(lastStderrRef);
              yield* Effect.logError(`yt-dlp exited with code ${exitCode}`, {
                id,
                name,
                stderr: stderrLine,
              });
              const firstError = yield* Ref.get(firstErrorRef);
              const errorBuffer = yield* Ref.get(errorBufferRef);
              const rawMsg =
                errorBuffer || firstError || stderrLine || `yt-dlp exited with code ${exitCode}`;
              yield* publishResult({
                _tag: "DownloadError",
                id,
                name,
                msg: friendlyDownloadError(rawMsg, hasExactFormat ? "exact" : "download"),
              });
            }
          });

          const execute = Effect.gen(function* () {
            let ran = false;
            while (!ran) {
              yield* awaitPauseGate(id);
              ran = yield* semaphore.withPermits(1)(
                Effect.gen(function* () {
                  // Release permit immediately if paused while waiting on the semaphore.
                  if (pauseGates.has(id)) return false;
                  yield* Effect.scoped(spawnAndConsume).pipe(
                    Effect.catchIf(
                      (err): err is ExistingOutput => err instanceof ExistingOutput,
                      (conflict) =>
                        publishResult({
                          _tag: "DownloadExists",
                          id,
                          name: conflict.title,
                          filePath: conflict.path,
                          url,
                        }),
                    ),
                  );
                  return true;
                }),
              );
            }
          }).pipe(
            Effect.catchCause((cause) => {
              if (Cause.hasInterruptsOnly(cause)) {
                return Effect.interrupt;
              }
              return Effect.gen(function* () {
                const name = yield* Ref.get(nameRef);
                const rawMsg = formatUnexpectedError(cause);
                const msg = friendlyDownloadError(rawMsg);
                yield* Effect.logError("Download failed unexpectedly", { id, cause });
                yield* publishResult({
                  _tag: "DownloadError",
                  id,
                  name: name || "Download failed",
                  msg,
                });
              });
            }),
            Effect.ensuring(
              Effect.gen(function* () {
                queuedIds.delete(id);
                pauseGates.delete(id);
                jobSpecs.delete(id);
                const keepingForPause = pausedJobs.has(id) || pendingPauseJobs.has(id);
                if (!keepingForPause) {
                  partialPathsById.delete(id);
                  pausedIds.delete(id);
                  stagingDirsById.delete(id);
                  stagingHomeById.delete(id);
                  if (!retainStaging) yield* Effect.promise(() => cleanupStagingDir(stagingDir));
                  yield* Effect.promise(() => persistStagingRoots());
                }
              }),
            ),
            Effect.onInterrupt(() =>
              Effect.gen(function* () {
                if (finished) return;
                const pendingJob = pendingPauseJobs.get(id);
                if (pendingJob) {
                  pendingPauseJobs.delete(id);
                  pausedJobs.set(id, pendingJob);
                  pausedIds.add(id);
                  yield* Effect.logInfo(`Download paused (interrupt): ${id}`);
                  yield* events.publish({ _tag: "DownloadPaused", id });
                  return;
                }
                yield* Effect.promise(() => cleanupPartialFiles(partialPaths));
                const name = yield* Ref.get(nameRef);
                yield* Effect.logInfo(`Download cancelled: ${name || id}`);
                yield* events.publish({ _tag: "DownloadCancel", id, name });
              }),
            ),
          );

          return yield* execute;
        });

        // Cache the effective yt-dlp invocation, including the page and authentication
        // options, so equivalent preferences share a result and a pending extraction.
        type ProbeRequest = {
          ytDlp: string;
          args: string[];
          env?: Record<string, string>;
          normalized: string;
          playlistStart: number;
          playlistEnd: number;
        };
        const probeCache = yield* Cache.makeWith(
          ({ ytDlp, args, env, normalized, playlistStart, playlistEnd }: ProbeRequest) =>
            Effect.gen(function* () {
              const result = yield* Effect.scoped(
                Effect.gen(function* () {
                  const handle = yield* spawner.spawn(
                    ChildProcess.make(ytDlp, args, {
                      windowsHide: true,
                      forceKillAfter: "2 seconds",
                      ...(env ? { extendEnv: true, env: env } : {}),
                    }),
                  );
                  const [stdout, stderr, code] = yield* Effect.all(
                    [
                      handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
                      handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
                      handle.exitCode,
                    ],
                    { concurrency: "unbounded" },
                  );
                  return {
                    stdout,
                    stderr: stderr.trim(),
                    ok: code === ChildProcessSpawner.ExitCode(0),
                  };
                }),
              ).pipe(
                Effect.timeoutOrElse({
                  // YouTube may contact several clients before returning its format list.
                  duration: sourceForUrl(normalized) === "YouTube" ? "45 seconds" : "20 seconds",
                  orElse: () => Effect.fail(new Error("Preview timed out")),
                }),
              );

              if (!result.ok || !result.stdout.trim()) {
                return yield* Effect.fail(
                  new Error(
                    friendlyDownloadError(
                      result.stderr || "Could not load link preview",
                      "preview",
                    ),
                  ),
                );
              }

              const parsed = yield* Effect.try({
                try: () => JSON.parse(result.stdout) as RawYtDlpProbeJson,
                catch: () => new Error("Could not parse link preview metadata"),
              });
              return parseMediaProbeResult(normalized, parsed, { playlistStart, playlistEnd });
            }),
          { capacity: 20, timeToLive: (exit) => (Exit.isSuccess(exit) ? "5 minutes" : 0) },
        );

        let activeProbes = 0;
        const beginProbe = operationGate.withPermit(
          Effect.gen(function* () {
            if (binaryUpdateInProgress) {
              return yield* Effect.fail(
                new Error("Wait for the tool update to finish before opening download options."),
              );
            }
            activeProbes++;
          }),
        );

        const probeUrl = (
          rawUrl: string,
          probeOptions?: { readonly playlistStart?: number; readonly playlistEnd?: number },
        ): Effect.Effect<MediaProbeResult, Error> =>
          Effect.acquireUseRelease(
            beginProbe,
            () =>
              Effect.gen(function* () {
                const trimmed = rawUrl.trim();
                const validUrl = yield* decodeMediaUrl(trimmed).pipe(
                  Effect.mapError(() => new Error("Enter a valid http(s) media URL")),
                );
                const normalized = normalizeMediaUrl(validUrl);
                const resolvedBinaries = yield* binaries.paths.pipe(
                  Effect.mapError((err) => new Error(`Missing ${err.binary}`)),
                );
                const prefs = yield* preferencesRepo.getAll;
                const nodeRuntime = resolveNodeRuntime(prefs.base.general.jsRuntimes);
                const playerClient =
                  sourceForUrl(normalized) === "YouTube"
                    ? prefs.base.extractor?.playerClient
                    : undefined;
                const { cookies, noCookies } = prefs.base.filesystem;
                if (cookies && !noCookies && !existsSync(cookies)) {
                  return yield* Effect.fail(
                    new Error("Cookies file not found. Select it again in Advanced settings."),
                  );
                }
                const playlistStart =
                  probeOptions?.playlistStart &&
                  Number.isInteger(probeOptions.playlistStart) &&
                  probeOptions.playlistStart > 0
                    ? probeOptions.playlistStart
                    : 1;
                const playlistEnd =
                  probeOptions?.playlistEnd &&
                  Number.isInteger(probeOptions.playlistEnd) &&
                  probeOptions.playlistEnd >= playlistStart
                    ? probeOptions.playlistEnd
                    : playlistStart + 49;
                const args = [
                  "--dump-single-json",
                  "--flat-playlist",
                  "--playlist-start",
                  String(playlistStart),
                  "--playlist-end",
                  String(playlistEnd),
                  "--no-warnings",
                  "--ignore-config",
                  ...(prefs.base.general.noJsRuntimes
                    ? ["--no-js-runtimes"]
                    : [
                        "--js-runtimes",
                        nodeRuntime.nodePath
                          ? `node:${nodeRuntime.nodePath}`
                          : prefs.base.general.jsRuntimes,
                      ]),
                  ...(prefs.base.videoSelection.noPlaylist &&
                  !prefs.base.videoSelection.yesPlaylist &&
                  !isPlaylistUrl(normalized)
                    ? ["--no-playlist"]
                    : []),
                  ...buildNetworkArgs(prefs.base),
                  ...(cookies && !noCookies ? ["--cookies", cookies] : []),
                  ...(prefs.base.filesystem.cookiesFromBrowser &&
                  !prefs.base.filesystem.noCookiesFromBrowser
                    ? ["--cookies-from-browser", prefs.base.filesystem.cookiesFromBrowser]
                    : []),
                  ...buildPlayerClientArgs(playerClient),
                  ...(prefs.base.general.remoteComponents && !prefs.base.general.noRemoteComponents
                    ? ["--remote-components", prefs.base.general.remoteComponents]
                    : []),
                  normalized,
                ];

                return yield* Cache.get(probeCache, {
                  ytDlp: resolvedBinaries.ytDlp,
                  args,
                  env: nodeRuntime.env,
                  normalized,
                  playlistStart,
                  playlistEnd,
                });
              }),
            () =>
              Effect.sync(() => {
                activeProbes--;
              }),
          ).pipe(Effect.mapError((err) => (err instanceof Error ? err : new Error(String(err)))));

        const startDownload = Effect.fn("DownloadManager.startDownload")(function* (
          rawUrl: string,
          startOptions?: {
            readonly overwrite?: boolean;
            readonly saveAsPath?: string;
            readonly playlistItems?: string;
            readonly overrides?: DownloadOverrides;
          },
        ) {
          const id = crypto.randomUUID();
          const trimmedUrl = rawUrl.trim();

          const validUrlResult = yield* decodeMediaUrl(trimmedUrl).pipe(Effect.result);
          if (validUrlResult._tag === "Failure") {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Invalid URL",
              msg: trimmedUrl,
            });
            return id;
          }

          const normalizedUrl = normalizeMediaUrl(validUrlResult.success);
          const storedPrefs = yield* preferencesRepo.getAll;
          const overrideResult = applyDownloadOverrides(storedPrefs, startOptions?.overrides);
          if (overrideResult.error) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Invalid download options",
              msg: overrideResult.error,
            });
            return id;
          }
          const prefs = overrideResult.prefs;
          const clipLabel = overrideResult.clipLabel;
          const playlistItems = startOptions?.playlistItems?.trim() || undefined;
          if (playlistItems && !isValidPlaylistItemsRange(playlistItems)) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Invalid download options",
              msg: "Enter playlist positions or ranges such as 1-5, 8, 12-.",
            });
            return id;
          }
          const probeUrl = prefs.base.network?.proxy?.trim()
            ? undefined
            : connectivityProbeUrl(normalizedUrl);

          if (probeUrl && !(yield* Cache.get(onlineCache, probeUrl))) {
            const source = sourceForUrl(normalizedUrl);
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Source unavailable",
              msg: `Couldn't reach ${source}. Check your connection or try again later.`,
            });
            return id;
          }

          const saveAsPath = startOptions?.saveAsPath;
          if (
            saveAsPath !== undefined &&
            (!isAbsolute(saveAsPath) ||
              saveAsPath.includes("\0") ||
              ["", ".", ".."].includes(basename(saveAsPath)))
          ) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Invalid destination",
              msg: "The saved file path is invalid. Start a new download to choose another destination.",
            });
            return id;
          }
          const outputDir = prefs.base.filesystem.output.trim();
          if (!saveAsPath && !outputDir) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Download folder not set",
              msg: "Select a download folder before downloading",
            });
            return id;
          }

          const cookiesFilePath = prefs.base.filesystem.cookies;
          if (cookiesFilePath && !prefs.base.filesystem.noCookies && !existsSync(cookiesFilePath)) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Cookies file not found",
              msg: "Selected cookies file was not found",
            });
            return id;
          }

          const compat = validateReencodeSettings(prefs);
          if (!compat.ok) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Incompatible container and codec",
              msg: compat.reason,
            });
            return id;
          }

          const overwrite = Boolean(startOptions?.overwrite);
          const destination = saveAsPath
            ? overwrite
              ? computeReplacementOutputLocation(saveAsPath)
              : computeCopyOutputLocation(saveAsPath)
            : undefined;
          const outputTemplate = destination?.relativeTemplate;
          const paths = prefs.base.filesystem.paths;
          const home = destination?.homeDir || paths?.home || paths?.output || outputDir;
          const stagingDir = resolveStagingDir(home, id);
          const stagingHomeDir = resolve(home);
          const started = yield* operationGate.withPermit(
            Effect.gen(function* () {
              if (binaryUpdateInProgress !== null) return false;
              stagingDirsById.set(id, stagingDir);
              stagingHomeById.set(id, stagingHomeDir);
              yield* FiberMap.run(
                activeDownloads,
                id,
                runDownload(id, {
                  url: normalizedUrl,
                  prefs,
                  overwrite,
                  replacePath: overwrite && saveAsPath ? resolve(saveAsPath) : undefined,
                  outputTemplate,
                  playlistItems,
                  stagingDir,
                  stagingHomeDir,
                  clipLabel,
                  hasExactFormat: Boolean(startOptions?.overrides?.exactFormat?.trim()),
                }),
              );
              return true;
            }),
          );

          if (!started) {
            const label = binaryUpdateInProgress === "ffmpeg" ? "FFmpeg" : "yt-dlp";
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: `${label} is updating`,
              msg: `${label} is being updated. Try again when the update finishes.`,
            });
          }

          return id;
        });

        const activeCount: Effect.Effect<number> = Effect.map(
          FiberMap.size(activeDownloads),
          (size) => size + pausedJobs.size + pendingPauseJobs.size,
        );

        const cleanupStaleStaging: Effect.Effect<void> = Effect.gen(function* () {
          const prefs = yield* preferencesRepo.getAll;
          const savedRoots = stagingRegistryPath
            ? yield* Effect.promise(() => readStagingRegistry(stagingRegistryPath))
            : [];
          const candidateRoots = [
            prefs.base.filesystem.output,
            prefs.base.filesystem.paths?.home ?? "",
            prefs.base.filesystem.paths?.output ?? "",
            ...savedRoots,
          ].filter((dir) => dir.trim().length > 0);
          yield* Effect.promise(() => cleanupStaleStagingRoots(candidateRoots, stagingDirsById));
          yield* Effect.promise(() => persistStagingRoots());
        });

        const resetDownloadArchive = operationGate.withPermit(
          Effect.gen(function* () {
            if (!downloadArchivePath)
              return yield* Effect.fail(new Error("Download archive unavailable"));
            if ((yield* activeCount) > 0) {
              return yield* Effect.fail(
                new Error("Finish or cancel downloads before clearing the archive."),
              );
            }
            yield* Effect.tryPromise({
              try: () => rm(downloadArchivePath, { force: true }),
              catch: () => new Error("Could not clear the download archive."),
            });
          }),
        );

        const beginBinaryUpdate = (binary: "yt-dlp" | "ffmpeg") =>
          operationGate.withPermit(
            Effect.gen(function* () {
              if (binaryUpdateInProgress !== null) return "already-updating" as const;
              if (activeProbes > 0 || (yield* activeCount) > 0) return "downloads-active" as const;
              binaryUpdateInProgress = binary;
              return "started" as const;
            }),
          );

        const endBinaryUpdate = operationGate.withPermit(
          Effect.gen(function* () {
            yield* Cache.invalidateAll(probeCache);
            binaryUpdateInProgress = null;
          }),
        );

        const cancelDownload = Effect.fn("DownloadManager.cancelDownload")(function* (id: string) {
          pendingPauseJobs.delete(id);
          if (pausedJobs.has(id)) {
            pausedJobs.delete(id);
            pausedIds.delete(id);
            const partials = partialPathsById.get(id);
            partialPathsById.delete(id);
            if (partials) {
              yield* Effect.promise(() => cleanupPartialFiles(partials));
            }
            const stagingDir = stagingDirsById.get(id);
            const stagingHome = stagingHomeById.get(id);
            stagingDirsById.delete(id);
            stagingHomeById.delete(id);
            if (stagingDir) {
              yield* Effect.promise(() => cleanupStagingDir(stagingDir));
            }
            if (stagingHome) {
              yield* Effect.promise(() => persistStagingRoots());
            }
            yield* events.publish({ _tag: "DownloadCancel", id, name: "" });
            return;
          }
          if (pausedIds.has(id)) {
            pausedIds.delete(id);
            yield* signalProcess(id, "SIGCONT");
          }
          // Interrupt a queued waiter without opening its gate and letting it spawn.
          yield* FiberMap.remove(activeDownloads, id);
        });

        const pauseDownload = Effect.fn("DownloadManager.pauseDownload")(function* (id: string) {
          if (pausedIds.has(id) || pendingPauseJobs.has(id)) return;
          if (queuedIds.has(id)) {
            const gate = yield* Deferred.make<void>();
            pauseGates.set(id, gate);
            pausedIds.add(id);
            yield* events.publish({ _tag: "DownloadPaused", id });
            return;
          }
          if (!pauseViaInterrupt && process.platform !== "win32") {
            const signalled = yield* signalProcess(id, "SIGSTOP");
            if (signalled) {
              pausedIds.add(id);
              yield* events.publish({ _tag: "DownloadPaused", id });
              return;
            }
          }
          // Windows and jobs between acquiring a slot and receiving a process
          // handle must interrupt and respawn. A queue gate is already too late.
          const job = jobSpecs.get(id);
          if (job) {
            pendingPauseJobs.set(id, job);
            yield* FiberMap.remove(activeDownloads, id);
            pendingPauseJobs.delete(id);
            return;
          }
          yield* Effect.logWarning(`Could not pause download ${id}`);
        });

        const resumeDownload = Effect.fn("DownloadManager.resumeDownload")(function* (id: string) {
          if (!pausedIds.has(id)) return;
          const gate = pauseGates.get(id);
          if (gate) {
            pauseGates.delete(id);
            pausedIds.delete(id);
            yield* Deferred.succeed(gate, void 0).pipe(Effect.ignore);
            yield* events.publish({ _tag: "DownloadResumed", id });
            return;
          }
          const pausedJob = pausedJobs.get(id);
          if (pausedJob) {
            yield* operationGate.withPermit(
              Effect.gen(function* () {
                if (binaryUpdateInProgress !== null || pausedJobs.get(id) !== pausedJob) return;
                pausedJobs.delete(id);
                pausedIds.delete(id);
                yield* events.publish({ _tag: "DownloadResumed", id });
                yield* FiberMap.run(activeDownloads, id, runDownload(id, pausedJob));
              }),
            );
            return;
          }
          const signalled = yield* signalProcess(id, "SIGCONT");
          if (signalled) {
            pausedIds.delete(id);
            yield* events.publish({ _tag: "DownloadResumed", id });
          } else {
            yield* Effect.logWarning(`Could not resume download ${id}`);
          }
        });

        return DownloadManager.of({
          startDownload,
          probeUrl,
          resetDownloadArchive,
          cancelDownload,
          pauseDownload,
          resumeDownload,
          activeCount,
          cleanupStaleStaging,
          beginBinaryUpdate,
          endBinaryUpdate,
        });
      }),
    );

  static readonly layer: Layer.Layer<
    DownloadManager,
    never,
    | ChildProcessSpawner.ChildProcessSpawner
    | BinaryResolver
    | PreferencesRepository
    | DownloadEvents
  > = Layer.unwrap(
    Effect.promise(async () => {
      const { app } = await import("electron");
      return DownloadManager.makeLayer({
        stagingRegistryPath: join(app.getPath("userData"), "staging-roots.json"),
        downloadArchivePath: join(app.getPath("userData"), "download-archive.txt"),
      });
    }),
  );
}
