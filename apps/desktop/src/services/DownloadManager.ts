import { existsSync } from "node:fs";
import { basename } from "node:path";

import type { Preferences } from "@grabbr/shared/preferences";
import { decodeMediaUrl } from "@grabbr/shared/url";
import { JsRuntimesEnum } from "@grabbr/shared/ytdlp";
import { Cause, Context, Effect, FiberMap, Layer, Ref, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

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
        if (Bun.which("bun")) return undefined;
        return basename(process.execPath).toLowerCase().startsWith("bun")
          ? process.execPath
          : undefined;
      };

      const runDownload = Effect.fn("DownloadManager.runDownload")(function* (
        id: string,
        url: string,
        prefs: Preferences,
      ) {
        const nameRef = yield* Ref.make("");
        const filePathRef = yield* Ref.make("");
        const lastStderrRef = yield* Ref.make("");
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

              const now = Date.now();
              if (downloadedBytes < lastPublishedBytes) {
                lastPublishedBytes = downloadedBytes;
              }
              const advanced = downloadedBytes - lastPublishedBytes >= 262_144;
              const aged = now - lastPublishedAt >= 500;
              if (!advanced && !aged) return;
              lastPublishedBytes = downloadedBytes;
              lastPublishedAt = now;

              yield* events.publish({
                _tag: "DownloadProgress",
                id,
                downloadedBytes,
                totalBytesEstimate: parseOptionalNumber(totalRaw),
                speed: parseOptionalNumber(speedRaw),
                eta: parseOptionalNumber(etaRaw),
              });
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
                  yield* Ref.set(nameRef, name);
                  yield* events.publish({
                    _tag: "DownloadStart",
                    id,
                    name,
                    thumbnail: thumbnailRaw && thumbnailRaw !== "NA" ? thumbnailRaw : undefined,
                    duration,
                    totalBytes,
                  });
                } else if (line.startsWith("after_move:")) {
                  yield* Ref.set(filePathRef, line.slice("after_move:".length));
                } else if (line.startsWith("progress:")) {
                  yield* publishProgress(line);
                } else if (!line.startsWith("[")) {
                  // Plain lines (legacy/tests): first is the title, next is the file path.
                  const currentName = yield* Ref.get(nameRef);
                  if (!currentName) {
                    yield* Ref.set(nameRef, line);
                    yield* events.publish({ _tag: "DownloadStart", id, name: line });
                  } else if (!(yield* Ref.get(filePathRef))) {
                    yield* Ref.set(filePathRef, line);
                  }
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
              msg: stderrLine || "Something went wrong",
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
                yield* Effect.logError("Download failed unexpectedly", { id, cause });
                yield* events.publish({
                  _tag: "DownloadError",
                  id,
                  name: name || "Download failed",
                  msg: "Something went wrong",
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

        const prefs = yield* preferencesRepo.getAll;
        const cookiesFilePath = prefs.base.filesystem.cookies;
        if (cookiesFilePath && !existsSync(cookiesFilePath)) {
          yield* events.publish({
            _tag: "DownloadError",
            id,
            name: "Cookies file not found",
            msg: "Selected cookies file was not found",
          });
          return id;
        }

        yield* FiberMap.run(activeDownloads, id, runDownload(id, validUrlResult.success, prefs));

        return id;
      });

      const cancelDownload = Effect.fn("DownloadManager.cancelDownload")(function* (id: string) {
        if (pausedIds.has(id)) {
          pausedIds.delete(id);
          yield* signalProcess(id, "SIGCONT");
        }
        yield* FiberMap.remove(activeDownloads, id);
      });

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
