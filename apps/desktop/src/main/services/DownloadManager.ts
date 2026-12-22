import { existsSync } from "node:fs";

import type { Preferences } from "@grabbr/shared/preferences";
import { decodeMediaUrl, normalizeMediaUrl } from "@grabbr/shared/url";
import { hasCustomOutputFlag, JsRuntimesEnum, parseCustomYtDlpArgs } from "@grabbr/shared/ytdlp";
import {
  Cause,
  Context,
  Deferred,
  Effect,
  FiberMap,
  Layer,
  Option,
  Ref,
  Semaphore,
  Stream,
} from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BinaryNotFoundError } from "../errors.ts";
import { findExecutable } from "../lib/which.ts";
import { buildDownloadArgs } from "../lib/ytdlp-args.ts";
import { BinaryResolver } from "./BinaryResolver.ts";
import { DownloadEvents } from "./DownloadEvents.ts";
import { PreferencesRepository } from "./PreferencesRepository.ts";

/** Maximum number of downloads running at the same time. */
const MAX_CONCURRENT_DOWNLOADS = 3;

const parseOptionalNumber = (raw: string | undefined): number | undefined => {
  if (!raw || raw === "NA") return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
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
];

const parseDownloadStage = (line: string): string | undefined => {
  for (const [prefix, label] of STAGE_PREFIXES) {
    if (line.startsWith(prefix)) return label;
  }
  return undefined;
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

/**
 * Maps raw yt-dlp stderr to a short, human-readable message. Applied to
 * every failure except Custom Args mode, where the user asked for raw
 * yt-dlp output and gets it verbatim.
 */
export const friendlyDownloadError = (raw: string): string => {
  const msg = raw.trim();
  if (!msg) return "Something went wrong";
  const t = msg.toLowerCase();
  if (/video unavailable|this video is unavailable|video is no longer available/.test(t)) {
    return "This video is unavailable — it may have been deleted, made private, or blocked in your region.";
  }
  if (/private video/.test(t)) return "This video is private.";
  if (/please sign in|sign in to confirm|login required|age-restricted|sign in required/.test(t)) {
    return "This content needs sign-in. Add a cookies.txt file in Advanced settings and try again.";
  }
  if (/http error 403|403 forbidden/.test(t)) {
    return "The site blocked this download (403). Try a different Player Client in Advanced settings, or add a cookies.txt file.";
  }
  if (/http error 429|too many requests|rate limit/.test(t)) {
    return "Too many requests — wait a few minutes and try again.";
  }
  if (/unsupported url|no suitable extractor|not a valid url/.test(t)) {
    return "This link isn't supported. Paste a YouTube or Instagram video, playlist, or post link.";
  }
  if (/requested format is not available|format is not available|no formats found/.test(t)) {
    return "That quality or format isn't available for this video. Try the Best preset.";
  }
  if (/ffmpeg|post-processing failed|postprocessing/.test(t)) {
    return "Conversion failed (FFmpeg). Try a different format, or turn off encoding in Options.";
  }
  if (/no space left on device/.test(t)) return "No space left on the destination disk.";
  if (/permission denied|access is denied/.test(t)) {
    return "Permission denied writing to the download folder. Choose a different folder in Settings.";
  }
  if (
    /urlopen error|timed out|timeout|connection (reset|refused|aborted)|name or service not known|temporary failure in name resolution|network is unreachable|getaddrinfo|econnreset|etimedout|enotfound/.test(
      t,
    )
  ) {
    return "No internet connection, or the site is unreachable. Check your connection and try again.";
  }
  return msg;
};

export class DownloadManager extends Context.Service<
  DownloadManager,
  {
    readonly startDownload: (url: string) => Effect.Effect<string>;
    readonly cancelDownload: (id: string) => Effect.Effect<void>;
    readonly pauseDownload: (id: string) => Effect.Effect<void>;
    readonly resumeDownload: (id: string) => Effect.Effect<void>;
    readonly activeCount: Effect.Effect<number>;
    readonly beginBinaryUpdate: (
      binary: "yt-dlp" | "ffmpeg",
    ) => Effect.Effect<"started" | "downloads-active" | "already-updating">;
    readonly endBinaryUpdate: Effect.Effect<void>;
  }
>()("grabbr/desktop/DownloadManager") {
  static readonly makeLayer = (options?: {
    readonly checkOnline?: (probeUrl: string) => Effect.Effect<boolean>;
    readonly pauseViaInterrupt?: boolean;
  }) =>
    Layer.effect(
      DownloadManager,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const binaries = yield* BinaryResolver;
        const preferencesRepo = yield* PreferencesRepository;
        const events = yield* DownloadEvents;
        const activeDownloads = yield* FiberMap.make<string, void, never>();
        const semaphore = yield* Semaphore.make(MAX_CONCURRENT_DOWNLOADS);
        const operationGate = yield* Semaphore.make(1);
        const handles = new Map<string, ChildProcessSpawner.ChildProcessHandle>();
        const pausedIds = new Set<string>();
        // Pause gates hold downloads that are paused *before* their process
        // spawns (still queued on the semaphore). Resuming completes the gate.
        const pauseGates = new Map<string, Deferred.Deferred<void>>();
        const knownIds = new Set<string>();
        // Windows has no SIGSTOP: pause there interrupts the process
        // gracefully (yt-dlp keeps its .part file) and resume respawns it
        // with the same url/prefs snapshot, continuing from the partial file.
        const pauseViaInterrupt = options?.pauseViaInterrupt ?? false;
        const jobSpecs = new Map<string, { readonly url: string; readonly prefs: Preferences }>();
        const pausedJobs = new Map<string, { readonly url: string; readonly prefs: Preferences }>();
        const pendingPauseJobs = new Map<
          string,
          { readonly url: string; readonly prefs: Preferences }
        >();
        let binaryUpdateInProgress: "yt-dlp" | "ffmpeg" | null = null;

        const connectivityProbeUrl = (mediaUrl: string): string => {
          const hostname = new URL(mediaUrl).hostname.toLowerCase();
          return hostname.includes("instagram") || hostname.endsWith("instagr.am")
            ? "https://www.instagram.com/"
            : "https://www.youtube.com/generate_204";
        };
        const rawCheckOnline =
          options?.checkOnline ??
          ((probeUrl: string) =>
            Effect.promise(async () => {
              try {
                const res = await fetch(probeUrl, { signal: AbortSignal.timeout(5000) });
                return res.status < 500;
              } catch {
                return false;
              }
            }));
        const onlineCache = new Map<
          string,
          { readonly checkedAt: number; readonly online: boolean }
        >();
        const checkOnline = (mediaUrl: string) =>
          Effect.gen(function* () {
            const probeUrl = connectivityProbeUrl(mediaUrl);
            const cached = onlineCache.get(probeUrl);
            const cacheDuration = cached?.online ? 30_000 : 3_000;
            if (cached && Date.now() - cached.checkedAt < cacheDuration) return cached.online;
            const result = yield* rawCheckOnline(probeUrl).pipe(
              Effect.catch(() => Effect.succeed(false)),
              Effect.timeoutOrElse({ duration: "6 seconds", orElse: () => Effect.succeed(false) }),
            );
            onlineCache.set(probeUrl, { checkedAt: Date.now(), online: result });
            return result;
          });

        const awaitPauseGate = (id: string) =>
          Effect.gen(function* () {
            const gate = pauseGates.get(id);
            if (gate) yield* Deferred.await(gate);
          });

        const resolveNodeRuntime = (
          jsRuntime: string,
        ): { readonly nodePath?: string; readonly env?: Record<string, string> } => {
          if (jsRuntime !== JsRuntimesEnum.NODE) return {};
          if (findExecutable("node")) return {};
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
          url: string,
          prefs: Preferences,
        ) {
          knownIds.add(id);
          jobSpecs.set(id, { url, prefs });
          const customArgsActive = parseCustomYtDlpArgs(prefs.base.general.customArgs).length > 0;
          const nameRef = yield* Ref.make("");
          const filePathRef = yield* Ref.make("");
          const lastStderrRef = yield* Ref.make("");
          const errorBufferRef = yield* Ref.make("");
          const startedRef = yield* Ref.make(false);
          const stageActiveRef = yield* Ref.make(false);
          let lastPublishedBytes = -1;
          let lastPublishedAt = 0;
          // Audio+video downloads report progress per stream; aggregate
          // completed streams so the bar never jumps backwards.
          let streamBaseBytes = 0;
          let lastStreamBytes = 0;
          let lastStreamCompleted = false;

          const spawnAndConsume = Effect.gen(function* () {
            const resolvedBinaries = yield* binaries.paths;
            const nodeRuntime = resolveNodeRuntime(prefs.base.general.jsRuntimes);
            const args = buildDownloadArgs(url, prefs, resolvedBinaries.ffmpeg, {
              nodePath: nodeRuntime.nodePath,
            });

            yield* Effect.logInfo("Starting yt-dlp download", { id, url });
            yield* events.publish({ _tag: "DownloadInit", id, url });

            yield* awaitPauseGate(id);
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
                pausedIds.delete(id);
                handles.delete(id);
              }),
            );

            const publishProgress = (line: string) =>
              Effect.gen(function* () {
                const [downloadedRaw, totalRaw, speedRaw, etaRaw] = line
                  .slice("progress:".length)
                  .split("|");
                const downloadedBytes = parseOptionalNumber(downloadedRaw);
                if (downloadedBytes === undefined) return;
                const totalBytesEstimate = parseOptionalNumber(totalRaw);

                const now = Date.now();
                const rawCompleted =
                  totalBytesEstimate !== undefined && downloadedBytes >= totalBytesEstimate;
                if (
                  downloadedBytes < lastStreamBytes &&
                  (lastStreamCompleted || downloadedBytes < lastStreamBytes * 0.5)
                ) {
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
                const completedStream = rawCompleted;
                const advanced = aggregatedBytes - lastPublishedBytes >= 262_144;
                const aged = now - lastPublishedAt >= 500;
                if (!completedStream && !advanced && !aged) return;
                lastPublishedBytes = aggregatedBytes;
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
                });
              });

            const handleStageLine = (line: string) =>
              Effect.gen(function* () {
                const stage = parseDownloadStage(line);
                if (stage) {
                  yield* Ref.set(stageActiveRef, true);
                  yield* events.publish({ _tag: "DownloadStage", id, stage });
                  return;
                }
                if (
                  line.startsWith("[download] Destination:") &&
                  (yield* Ref.get(stageActiveRef))
                ) {
                  yield* Ref.set(stageActiveRef, false);
                  yield* events.publish({ _tag: "DownloadStage", id, stage: "" });
                }
              });

            const consumeStdout = handle.stdout.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.map((line) => line.trim()),
              Stream.filter((line) => line.length > 0),
              Stream.runForEach((line) =>
                Effect.gen(function* () {
                  if (line.startsWith("before_dl:")) {
                    const parts = line.slice("before_dl:".length).split("|");
                    const totalBytes = parseOptionalNumber(parts.pop());
                    const duration = parseOptionalNumber(parts.pop());
                    const thumbnailRaw = parts.pop();
                    const name = parts.join("|");
                    const alreadyStarted = yield* Ref.get(startedRef);
                    if (!alreadyStarted) {
                      yield* Ref.set(startedRef, true);
                      yield* Ref.set(nameRef, name);
                      yield* events.publish({
                        _tag: "DownloadStart",
                        id,
                        name,
                        thumbnail: thumbnailRaw && thumbnailRaw !== "NA" ? thumbnailRaw : undefined,
                        duration,
                        totalBytes,
                      });
                    }
                  } else if (line.startsWith("after_move:")) {
                    const movedPath = line.slice("after_move:".length);
                    const existingPath = yield* Ref.get(filePathRef);
                    if (!existingPath && movedPath) {
                      yield* Ref.set(filePathRef, movedPath);
                    }
                  } else if (line.startsWith("progress:")) {
                    yield* publishProgress(line);
                  } else {
                    yield* handleStageLine(line);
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
                  if (line.startsWith("[download]")) {
                    yield* Effect.logDebug(`yt-dlp progress [${id}]: ${line}`);
                    return;
                  }
                  const stage = parseDownloadStage(line);
                  if (stage) {
                    yield* Ref.set(stageActiveRef, true);
                    yield* events.publish({ _tag: "DownloadStage", id, stage });
                    return;
                  }
                  yield* Effect.logError(`yt-dlp stderr [${id}]: ${line}`);
                  if (line.startsWith("ERROR:")) {
                    yield* Ref.set(errorBufferRef, line);
                    yield* Ref.set(lastStderrRef, line);
                  } else {
                    const buf = yield* Ref.get(errorBufferRef);
                    if (buf) {
                      const next = `${buf} ${line}`;
                      yield* Ref.set(errorBufferRef, next.length > 512 ? next.slice(-512) : next);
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

            const name = yield* Ref.get(nameRef);
            const filePath = yield* Ref.get(filePathRef);

            if (exitCode === ChildProcessSpawner.ExitCode(0)) {
              yield* Effect.logInfo(`Download completed: ${name}`);
              yield* events.publish({
                _tag: "DownloadComplete",
                id,
                name,
                filePath,
              });
            } else {
              const stderrLine = yield* Ref.get(lastStderrRef);
              yield* Effect.logError(`yt-dlp exited with code ${exitCode}`, {
                id,
                name,
                stderr: stderrLine,
              });
              const errorBuffer = yield* Ref.get(errorBufferRef);
              const rawMsg = errorBuffer || stderrLine || `yt-dlp exited with code ${exitCode}`;
              yield* events.publish({
                _tag: "DownloadError",
                id,
                name,
                msg: customArgsActive ? rawMsg : friendlyDownloadError(rawMsg),
              });
            }
          });

          const execute = Effect.gen(function* () {
            yield* awaitPauseGate(id);
            yield* semaphore.withPermits(1)(spawnAndConsume.pipe(Effect.scoped));
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                knownIds.delete(id);
                pauseGates.delete(id);
                if (!pausedJobs.has(id)) {
                  pausedIds.delete(id);
                }
                jobSpecs.delete(id);
              }),
            ),
            Effect.catchCause((cause) => {
              if (Cause.hasInterruptsOnly(cause)) {
                return Effect.interrupt;
              }
              return Effect.gen(function* () {
                const name = yield* Ref.get(nameRef);
                const rawMsg = formatUnexpectedError(cause);
                const msg = customArgsActive ? rawMsg : friendlyDownloadError(rawMsg);
                yield* Effect.logError("Download failed unexpectedly", { id, cause });
                yield* events.publish({
                  _tag: "DownloadError",
                  id,
                  name: name || "Download failed",
                  msg,
                });
              });
            }),
            Effect.onInterrupt(() =>
              Effect.gen(function* () {
                const pendingJob = pendingPauseJobs.get(id);
                if (pendingJob) {
                  pendingPauseJobs.delete(id);
                  pausedJobs.set(id, pendingJob);
                  pausedIds.add(id);
                  yield* Effect.logInfo(`Download paused (interrupt): ${id}`);
                  yield* events.publish({ _tag: "DownloadPaused", id });
                  return;
                }
                const name = yield* Ref.get(nameRef);
                yield* Effect.logInfo(`Download cancelled: ${name || id}`);
                yield* events.publish({ _tag: "DownloadCancel", id, name });
              }),
            ),
          );

          return yield* execute;
        });

        const startDownload = Effect.fn("DownloadManager.startDownload")(function* (
          rawUrl: string,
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

          if (!(yield* checkOnline(normalizedUrl))) {
            const source = connectivityProbeUrl(normalizedUrl).includes("instagram")
              ? "Instagram"
              : "YouTube";
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Source unavailable",
              msg: `Couldn't reach ${source}. Check your connection or try again later.`,
            });
            return id;
          }

          const prefs = yield* preferencesRepo.getAll;
          const customArgs = parseCustomYtDlpArgs(prefs.base.general.customArgs);
          const customOutputProvided = customArgs.length > 0 && hasCustomOutputFlag(customArgs);
          const outputDir = prefs.base.filesystem.output.trim();
          if (!outputDir && !customOutputProvided) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Download folder not set",
              msg: "Select a download folder before downloading",
            });
            return id;
          }

          const cookiesFilePath = prefs.base.filesystem.cookies;
          if (customArgs.length === 0 && cookiesFilePath && !existsSync(cookiesFilePath)) {
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name: "Cookies file not found",
              msg: "Selected cookies file was not found",
            });
            return id;
          }

          const started = yield* operationGate.withPermit(
            Effect.gen(function* () {
              if (binaryUpdateInProgress !== null) return false;
              yield* FiberMap.run(activeDownloads, id, runDownload(id, normalizedUrl, prefs));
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

        const beginBinaryUpdate = (binary: "yt-dlp" | "ffmpeg") =>
          operationGate.withPermit(
            Effect.gen(function* () {
              if (binaryUpdateInProgress !== null) return "already-updating" as const;
              if ((yield* activeCount) > 0) return "downloads-active" as const;
              binaryUpdateInProgress = binary;
              return "started" as const;
            }),
          );

        const endBinaryUpdate = operationGate.withPermit(
          Effect.sync(() => {
            binaryUpdateInProgress = null;
          }),
        );

        const cancelDownload = Effect.fn("DownloadManager.cancelDownload")(function* (id: string) {
          pendingPauseJobs.delete(id);
          if (pausedJobs.has(id)) {
            pausedJobs.delete(id);
            pausedIds.delete(id);
            yield* events.publish({ _tag: "DownloadCancel", id, name: "" });
            return;
          }
          if (pausedIds.has(id)) {
            pausedIds.delete(id);
            yield* signalProcess(id, "SIGCONT");
          }
          const gate = pauseGates.get(id);
          if (gate) {
            pauseGates.delete(id);
            yield* Deferred.succeed(gate, void 0).pipe(Effect.ignore);
          }
          yield* FiberMap.remove(activeDownloads, id);
        });

        const pauseDownload = Effect.fn("DownloadManager.pauseDownload")(function* (id: string) {
          if (pauseGates.has(id) || pausedJobs.has(id) || pendingPauseJobs.has(id)) return;
          if (!pauseViaInterrupt && process.platform !== "win32") {
            const signalled = yield* signalProcess(id, "SIGSTOP");
            if (signalled) {
              pausedIds.add(id);
              yield* events.publish({ _tag: "DownloadPaused", id });
              return;
            }
          }
          // Windows (or tests): no SIGSTOP — interrupt gracefully and keep
          // the job spec so resume can respawn it from the .part file.
          if (handles.has(id)) {
            const job = jobSpecs.get(id);
            if (job) {
              pendingPauseJobs.set(id, job);
              yield* FiberMap.remove(activeDownloads, id);
              // Clear if the download exited normally before interruption.
              pendingPauseJobs.delete(id);
              return;
            }
          }
          // Not spawned yet (queued on the semaphore): hold it at the gate
          // instead of silently doing nothing.
          if (knownIds.has(id)) {
            const gate = yield* Deferred.make<void>();
            pauseGates.set(id, gate);
            pausedIds.add(id);
            yield* events.publish({ _tag: "DownloadPaused", id });
            return;
          }
          yield* Effect.logWarning(`Could not pause download ${id}`);
        });

        const resumeDownload = Effect.fn("DownloadManager.resumeDownload")(function* (id: string) {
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
                yield* FiberMap.run(
                  activeDownloads,
                  id,
                  runDownload(id, pausedJob.url, pausedJob.prefs),
                );
                yield* events.publish({ _tag: "DownloadResumed", id });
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
          cancelDownload,
          pauseDownload,
          resumeDownload,
          activeCount,
          beginBinaryUpdate,
          endBinaryUpdate,
        });
      }),
    );

  static readonly layer = DownloadManager.makeLayer();
}
