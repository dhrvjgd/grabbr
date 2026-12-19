import { accessSync, constants, existsSync } from "node:fs";

import type { YtdlpUpdateResult } from "@grabbr/contracts/rpc";
import { Context, Duration, Effect, Layer, Option, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { YtDlpError } from "../errors.ts";
import { BinaryResolver } from "./BinaryResolver.ts";
import { BinarySetup } from "./BinarySetup.ts";
import { DownloadManager } from "./DownloadManager.ts";

const isBinaryWritable = (filePath: string): boolean => {
  try {
    accessSync(filePath, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const NON_UPDATABLE_RE =
  /installed (?:by|with|via)|package manager|permission denied|read-only|cannot update|self-update|externally/i;

export class YtDlpService extends Context.Service<
  YtDlpService,
  {
    readonly getVersion: Effect.Effect<string, YtDlpError>;
    readonly update: Effect.Effect<YtdlpUpdateResult, YtDlpError>;
  }
>()("grabbr/desktop/YtDlpService") {
  static readonly layer = Layer.effect(
    YtDlpService,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const binaries = yield* BinaryResolver;
      const maybeDownloads = yield* Effect.serviceOption(DownloadManager);
      const maybeBinarySetup = yield* Effect.serviceOption(BinarySetup);
      const updateSemaphore = yield* Semaphore.make(1);

      const resolveYtDlp = (command: string) =>
        binaries.resolveBinary("yt-dlp").pipe(
          Effect.mapError(
            (cause) =>
              new YtDlpError({
                command,
                message: `yt-dlp binary not found (${cause.binary})`,
                cause,
              }),
          ),
        );

      const runCommandText = Effect.fn("YtDlpService.runCommandText")(function* (
        args: ReadonlyArray<string>,
        timeout: Duration.Input,
      ) {
        const ytDlpPath = yield* resolveYtDlp(args.join(" "));

        return yield* Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make(ytDlpPath, args, { windowsHide: true }),
            );

            const [stdout, stderr, exitCode] = yield* Effect.all(
              [
                handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
                handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
                handle.exitCode,
              ],
              { concurrency: "unbounded" },
            );

            if (exitCode !== ChildProcessSpawner.ExitCode(0)) {
              return yield* new YtDlpError({
                command: args.join(" "),
                exitCode,
                message: stderr.trim() || `yt-dlp exited with code ${exitCode}`,
              });
            }

            return { stdout: stdout.trim(), stderr: stderr.trim() };
          }),
        ).pipe(
          Effect.timeoutOrElse({
            duration: timeout,
            orElse: () =>
              Effect.fail(
                new YtDlpError({
                  command: args.join(" "),
                  message: `yt-dlp ${args[0]} timed out`,
                }),
              ),
          }),
          Effect.catchTag(
            "PlatformError",
            (cause) =>
              new YtDlpError({
                command: args.join(" "),
                message: cause.message,
                cause,
              }),
          ),
        );
      });

      const getVersion = runCommandText(["--version"], "10 seconds").pipe(
        Effect.map(({ stdout }) => stdout),
        Effect.withSpan("YtDlpService.getVersion"),
      );

      const installManagedFallback = () =>
        Option.isSome(maybeBinarySetup)
          ? maybeBinarySetup.value.setupYtDlp.pipe(
              Effect.mapError(
                (cause) =>
                  new YtDlpError({
                    command: "--update",
                    message: cause.message,
                    cause,
                  }),
              ),
              Effect.andThen(getVersion),
              Effect.map((version) => ({ alreadyLatest: false, version })),
            )
          : Effect.fail(
              new YtDlpError({
                command: "--update",
                message: "yt-dlp is managed externally and cannot self-update",
              }),
            );

      const update = updateSemaphore
        .withPermit(
          Effect.gen(function* () {
            const lockResult = Option.isSome(maybeDownloads)
              ? yield* maybeDownloads.value.beginYtDlpUpdate
              : "started";
            if (lockResult !== "started") {
              return yield* new YtDlpError({
                command: "--update",
                message:
                  lockResult === "downloads-active"
                    ? "Cannot update yt-dlp while downloads are in progress"
                    : "A yt-dlp update is already in progress",
              });
            }

            const performUpdate = Effect.gen(function* () {
              const ytDlpPath = yield* resolveYtDlp("--update");
              // When yt-dlp resolves to an existing read-only binary on disk (skipping virtual test paths),
              // install a managed copy into userData/bin instead of failing on self-update.
              if (existsSync(ytDlpPath) && !isBinaryWritable(ytDlpPath)) {
                yield* Effect.logInfo("System yt-dlp is read-only; installing managed copy", {
                  ytDlpPath,
                });
                return yield* installManagedFallback();
              }

              yield* Effect.logInfo("Starting yt-dlp update...");
              const updateResult = yield* runCommandText(["--update"], "5 minutes").pipe(
                Effect.result,
              );
              if (updateResult._tag === "Failure") {
                if (NON_UPDATABLE_RE.test(updateResult.failure.message)) {
                  yield* Effect.logInfo(
                    "yt-dlp refused self-update; installing managed copy",
                    updateResult.failure,
                  );
                  return yield* installManagedFallback();
                }
                return yield* Effect.fail(updateResult.failure);
              }

              const { stdout, stderr } = updateResult.success;
              const alreadyLatest = /is up to date/i.test(`${stdout}\n${stderr}`);
              const version = yield* getVersion;
              return { alreadyLatest, version };
            });

            return yield* performUpdate.pipe(
              Effect.ensuring(
                Option.isSome(maybeDownloads) ? maybeDownloads.value.endYtDlpUpdate : Effect.void,
              ),
            );
          }),
        )
        .pipe(Effect.withSpan("YtDlpService.update"));

      return YtDlpService.of({
        getVersion,
        update,
      });
    }),
  );
}
