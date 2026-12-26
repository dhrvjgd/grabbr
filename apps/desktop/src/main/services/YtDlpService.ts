import { accessSync, constants, existsSync } from "node:fs";
import { dirname } from "node:path";

import type { YtdlpUpdateResult } from "@grabbr/contracts/rpc";
import { compareNumericVersion, parseYtDlpVersion } from "@grabbr/shared/binaries";
import { Context, Duration, Effect, Layer, Option, Semaphore, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { YtDlpError } from "../errors.ts";
import { BinaryResolver } from "./BinaryResolver.ts";
import { BinarySetup } from "./BinarySetup.ts";
import { BinaryUpdateStateService } from "./BinaryUpdateState.ts";
import { DownloadManager } from "./DownloadManager.ts";

const isBinaryWritable = (filePath: string): boolean => {
  try {
    accessSync(filePath, constants.W_OK);
    if (process.platform !== "win32") {
      accessSync(dirname(filePath), constants.W_OK);
    }
    return true;
  } catch {
    return false;
  }
};

const NON_UPDATABLE_RE =
  /installed (?:by|with|via)|package manager|read-only|self-update|externally/i;

export type YtDlpAutoUpdateResult =
  | { readonly status: "updated"; readonly version: string }
  | { readonly status: "up-to-date"; readonly version: string }
  | { readonly status: "skipped-active" }
  | { readonly status: "skipped-error" };

const defaultFetchLatestYtDlpTag = (): Effect.Effect<string | null> =>
  Effect.promise(async () => {
    try {
      // Use HEAD redirect instead of unauthenticated GitHub REST API (60 req/hr/IP limit).
      const response = await fetch("https://github.com/yt-dlp/yt-dlp/releases/latest", {
        method: "HEAD",
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      const location = response.headers.get("location");
      if (!location) return null;
      const parsed = new URL(location, "https://github.com");
      if (parsed.hostname !== "github.com") return null;
      const tagMatch = /\/yt-dlp\/yt-dlp\/releases\/tag\/([^/?#]+)/.exec(parsed.pathname);
      return tagMatch?.[1] ?? null;
    } catch {
      return null;
    }
  });

export class YtDlpService extends Context.Service<
  YtDlpService,
  {
    readonly getVersion: Effect.Effect<string, YtDlpError>;
    readonly update: Effect.Effect<YtdlpUpdateResult, YtDlpError>;
    readonly checkAndAutoUpdate: (options?: {
      readonly fetchLatestTag?: () => Effect.Effect<string | null>;
    }) => Effect.Effect<YtDlpAutoUpdateResult>;
  }
>()("grabbr/desktop/YtDlpService") {
  static readonly layer = Layer.effect(
    YtDlpService,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const binaries = yield* BinaryResolver;
      const maybeDownloads = yield* Effect.serviceOption(DownloadManager);
      const maybeBinarySetup = yield* Effect.serviceOption(BinarySetup);
      const maybeUpdateState = yield* Effect.serviceOption(BinaryUpdateStateService);
      const updateSemaphore = yield* Semaphore.make(1);

      const setYtDlpState = (next: "idle" | "checking" | "updating") =>
        Option.isSome(maybeUpdateState) ? maybeUpdateState.value.setYtDlp(next) : Effect.void;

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

      const performUpdateBody = Effect.gen(function* () {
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
        const updateResult = yield* runCommandText(["--update"], "5 minutes").pipe(Effect.result);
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

      const update = Effect.gen(function* () {
        return yield* updateSemaphore.withPermit(
          Effect.gen(function* () {
            if (Option.isSome(maybeUpdateState)) {
              const state = yield* maybeUpdateState.value.getState;
              if (state.ytDlp === "checking") {
                return yield* new YtDlpError({
                  command: "--update",
                  message: "Already checking for yt-dlp updates",
                });
              }
              if (state.ytDlp === "updating") {
                return yield* new YtDlpError({
                  command: "--update",
                  message: "A yt-dlp update is already in progress",
                });
              }
              if (state.ffmpeg !== "idle") {
                return yield* new YtDlpError({
                  command: "--update",
                  message: "Wait for the FFmpeg operation to finish",
                });
              }
            }

            const lockResult = Option.isSome(maybeDownloads)
              ? yield* maybeDownloads.value.beginBinaryUpdate("yt-dlp")
              : "started";
            if (lockResult !== "started") {
              return yield* new YtDlpError({
                command: "--update",
                message:
                  lockResult === "downloads-active"
                    ? "Cannot update yt-dlp while downloads are in progress"
                    : "Another binary update is already in progress",
              });
            }

            return yield* Effect.uninterruptibleMask((restore) =>
              Effect.gen(function* () {
                yield* setYtDlpState("updating");
                return yield* restore(performUpdateBody).pipe(
                  Effect.ensuring(
                    Effect.gen(function* () {
                      yield* setYtDlpState("idle");
                      if (Option.isSome(maybeDownloads)) {
                        yield* maybeDownloads.value.endBinaryUpdate;
                      }
                    }),
                  ),
                );
              }),
            );
          }),
        );
      }).pipe(Effect.withSpan("YtDlpService.update"));

      const checkAndAutoUpdate = (options?: {
        readonly fetchLatestTag?: () => Effect.Effect<string | null>;
      }): Effect.Effect<YtDlpAutoUpdateResult> =>
        Effect.gen(function* () {
          return yield* updateSemaphore.withPermit(
            Effect.gen(function* () {
              if (Option.isSome(maybeUpdateState)) {
                const state = yield* maybeUpdateState.value.getState;
                if (state.ytDlp !== "idle" || state.ffmpeg !== "idle") {
                  return { status: "skipped-active" as const };
                }
              }
              if (Option.isSome(maybeDownloads) && (yield* maybeDownloads.value.activeCount) > 0) {
                return { status: "skipped-active" as const };
              }

              let lockAcquired = false;
              const fetchLatestTag = options?.fetchLatestTag ?? defaultFetchLatestYtDlpTag;

              const work = Effect.gen(function* () {
                yield* setYtDlpState("checking");
                const [localRes, remoteTag] = yield* Effect.all(
                  [getVersion.pipe(Effect.option), fetchLatestTag()],
                  { concurrency: "unbounded" },
                );
                if (Option.isNone(localRes) || !remoteTag) {
                  return { status: "skipped-error" as const };
                }
                const localVersion = parseYtDlpVersion(localRes.value);
                const remoteVersion = parseYtDlpVersion(remoteTag);
                if (!localVersion || !remoteVersion) {
                  return { status: "skipped-error" as const };
                }
                if (compareNumericVersion(remoteVersion, localVersion) <= 0) {
                  return { status: "up-to-date" as const, version: localRes.value };
                }

                if (Option.isSome(maybeDownloads)) {
                  const lockResult = yield* maybeDownloads.value.beginBinaryUpdate("yt-dlp");
                  if (lockResult !== "started") {
                    return { status: "skipped-active" as const };
                  }
                  lockAcquired = true;
                }

                yield* setYtDlpState("updating");
                const result = yield* performUpdateBody.pipe(Effect.result);
                if (result._tag === "Failure") {
                  yield* Effect.logWarning("Background yt-dlp update failed", result.failure);
                  return { status: "skipped-error" as const };
                }
                return { status: "updated" as const, version: result.success.version };
              });

              return yield* work.pipe(
                Effect.ensuring(
                  Effect.gen(function* () {
                    yield* setYtDlpState("idle");
                    if (lockAcquired && Option.isSome(maybeDownloads)) {
                      yield* maybeDownloads.value.endBinaryUpdate;
                    }
                  }),
                ),
              );
            }),
          );
        }).pipe(Effect.withSpan("YtDlpService.checkAndAutoUpdate"));

      return YtDlpService.of({
        getVersion,
        update,
        checkAndAutoUpdate,
      });
    }),
  );
}
