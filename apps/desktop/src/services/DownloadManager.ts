import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import type { Preferences } from "@grabbr/shared/preferences";
import { decodeMediaUrl, normalizeMediaUrl } from "@grabbr/shared/url";
import { hasCustomOutputFlag, JsRuntimesEnum, parseCustomYtDlpArgs } from "@grabbr/shared/ytdlp";
import { Cause, Context, Effect, FiberMap, Layer, Option, Ref, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BinaryNotFoundError } from "../errors.ts";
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

export class DownloadManager extends Context.Service<
  DownloadManager,
  {
    readonly startDownload: (url: string) => Effect.Effect<string>;
    readonly cancelDownload: (id: string) => Effect.Effect<void>;
    readonly pauseDownload: (id: string) => Effect.Effect<void>;
    readonly resumeDownload: (id: string) => Effect.Effect<void>;
    readonly activeCount: Effect.Effect<number>;
  }
>()("grabbr/desktop/DownloadManager") {
  static readonly layer = Layer.effect(
    DownloadManager,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const binaries = yield* BinaryResolver;
      const preferencesRepo = yield* PreferencesRepository;
      const events = yield* DownloadEvents;
      const activeDownloads = yield* FiberMap.make<string, void, never>();
      const semaphore = yield* Semaphore.make(MAX_CONCURRENT_DOWNLOADS);
      const handles = new Map<string, ChildProcessSpawner.ChildProcessHandle>();
      const pausedIds = new Set<string>();

      const resolveBundledBunPath = (jsRuntime: string): string | undefined => {
        if (jsRuntime !== JsRuntimesEnum.BUN) return undefined;
        const execBase = basename(process.execPath).toLowerCase();
        if (execBase.startsWith("bun")) {
          return process.execPath;
        }
        const siblingName = process.platform === "win32" ? "bun.exe" : "bun";
        const siblingPath = join(dirname(process.execPath), siblingName);
        if (existsSync(siblingPath)) {
          return siblingPath;
        }
        return undefined;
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
          for (const id of [...pausedIds]) {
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
        const nameRef = yield* Ref.make("");
        const filePathRef = yield* Ref.make("");
        const lastStderrRef = yield* Ref.make("");
        const startedRef = yield* Ref.make(false);
        const stageActiveRef = yield* Ref.make(false);
        let lastPublishedBytes = -1;
        let lastPublishedAt = 0;

        const spawnAndConsume = Effect.gen(function* () {
          const resolvedBinaries = yield* binaries.paths;
          const bunPath = resolveBundledBunPath(prefs.base.general.jsRuntimes);
          const args = buildDownloadArgs(url, prefs, resolvedBinaries.ffmpeg, { bunPath });

          yield* Effect.logInfo("Starting yt-dlp download", { id, url });
          yield* events.publish({ _tag: "DownloadInit", id, url });

          const handle = yield* spawner.spawn(
            ChildProcess.make(resolvedBinaries.ytDlp, args, {
              windowsHide: true,
              forceKillAfter: "2 seconds",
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
              if (downloadedBytes < lastPublishedBytes) {
                lastPublishedBytes = -1;
                lastPublishedAt = 0;
              }
              const completedStream =
                totalBytesEstimate !== undefined && downloadedBytes >= totalBytesEstimate;
              const advanced = downloadedBytes - lastPublishedBytes >= 262_144;
              const aged = now - lastPublishedAt >= 500;
              if (!completedStream && !advanced && !aged) return;
              lastPublishedBytes = downloadedBytes;
              lastPublishedAt = now;

              if (yield* Ref.get(stageActiveRef)) {
                yield* Ref.set(stageActiveRef, false);
                yield* events.publish({ _tag: "DownloadStage", id, stage: "" });
              }

              yield* events.publish({
                _tag: "DownloadProgress",
                id,
                downloadedBytes,
                totalBytesEstimate,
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
              if (line.startsWith("[download] Destination:") && (yield* Ref.get(stageActiveRef))) {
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
                const prev = yield* Ref.get(lastStderrRef);
                if (!prev.startsWith("ERROR:") || line.startsWith("ERROR:")) {
                  yield* Ref.set(lastStderrRef, line);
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
            yield* events.publish({
              _tag: "DownloadError",
              id,
              name,
              msg: stderrLine || `yt-dlp exited with code ${exitCode}`,
            });
          }
        });

        const execute = semaphore
          .withPermits(1)(spawnAndConsume.pipe(Effect.scoped))
          .pipe(
            Effect.catchCause((cause) => {
              if (Cause.hasInterruptsOnly(cause)) {
                return Effect.interrupt;
              }
              return Effect.gen(function* () {
                const name = yield* Ref.get(nameRef);
                const msg = formatUnexpectedError(cause);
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
                const name = yield* Ref.get(nameRef);
                yield* Effect.logInfo(`Download cancelled: ${name || id}`);
                yield* events.publish({ _tag: "DownloadCancel", id, name });
              }),
            ),
          );

        return yield* execute;
      });

      const startDownload = Effect.fn("DownloadManager.startDownload")(function* (rawUrl: string) {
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

        yield* FiberMap.run(activeDownloads, id, runDownload(id, normalizedUrl, prefs));

        return id;
      });

      const cancelDownload = Effect.fn("DownloadManager.cancelDownload")(function* (id: string) {
        if (pausedIds.has(id)) {
          pausedIds.delete(id);
          yield* signalProcess(id, "SIGCONT");
        }
        yield* FiberMap.remove(activeDownloads, id);
      });

      const pauseDownload = Effect.fn("DownloadManager.pauseDownload")(function* (id: string) {
        const signalled = yield* signalProcess(id, "SIGSTOP");
        if (signalled) {
          pausedIds.add(id);
          yield* events.publish({ _tag: "DownloadPaused", id });
        } else {
          yield* Effect.logWarning(`Could not pause download ${id}`);
        }
      });

      const resumeDownload = Effect.fn("DownloadManager.resumeDownload")(function* (id: string) {
        const signalled = yield* signalProcess(id, "SIGCONT");
        if (signalled) {
          pausedIds.delete(id);
          yield* events.publish({ _tag: "DownloadResumed", id });
        } else {
          yield* Effect.logWarning(`Could not resume download ${id}`);
        }
      });

      const activeCount = FiberMap.size(activeDownloads);

      return DownloadManager.of({
        startDownload,
        cancelDownload,
        pauseDownload,
        resumeDownload,
        activeCount,
      });
    }),
  );
}
