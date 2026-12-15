import type { YtdlpUpdateResult } from "@grabbr/contracts/rpc";
import { Context, Effect, Layer, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { YtDlpError } from "../errors.ts";
import { BinaryResolver } from "./BinaryResolver.ts";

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

      const runCommandText = Effect.fn("YtDlpService.runCommandText")(function* (
        args: ReadonlyArray<string>,
      ) {
        const ytDlpPath = yield* binaries.resolveBinary("yt-dlp").pipe(
          Effect.mapError(
            (cause) =>
              new YtDlpError({
                command: args.join(" "),
                message: `yt-dlp binary not found (${cause.binary})`,
                cause,
              }),
          ),
        );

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

      const getVersion = runCommandText(["--version"]).pipe(
        Effect.map(({ stdout }) => stdout),
        Effect.withSpan("YtDlpService.getVersion"),
      );

      const update = Effect.gen(function* () {
        yield* Effect.logInfo("Starting yt-dlp update...");
        const { stdout, stderr } = yield* runCommandText(["--update"]);
        const alreadyLatest = /is up to date/i.test(`${stdout}\n${stderr}`);
        const version = yield* getVersion;
        return { alreadyLatest, version };
      }).pipe(Effect.withSpan("YtDlpService.update"));

      return YtDlpService.of({
        getVersion,
        update,
      });
    }),
  );
}
