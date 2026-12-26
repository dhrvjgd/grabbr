import { type ChildProcess as NodeChild, spawn } from "node:child_process";
import { join } from "node:path";
import { Readable } from "node:stream";

import { Duration, Effect, Layer, PlatformError, Redacted, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const resolveWord = (word: string | Redacted.Redacted<string>): string =>
  Redacted.isRedacted(word) ? Redacted.value(word) : word;

const buildEnv = (options: ChildProcess.CommandOptions): NodeJS.ProcessEnv | undefined => {
  if (!options.env && options.extendEnv !== false) {
    return undefined;
  }

  const baseEnv: NodeJS.ProcessEnv = options.extendEnv === false ? {} : { ...process.env };

  if (options.env) {
    for (const [key, value] of Object.entries(options.env)) {
      if (value === undefined) {
        delete baseEnv[key];
      } else {
        baseEnv[key] = resolveWord(value);
      }
    }
  }

  return baseEnv;
};

const toStdioOption = (
  value:
    | ChildProcess.CommandOptions["stdin"]
    | ChildProcess.CommandOptions["stdout"]
    | ChildProcess.CommandOptions["stderr"],
): "pipe" | "inherit" | "ignore" | number => {
  if (!value) return "pipe";
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    return value === "overlapped" ? "pipe" : value;
  }
  if ("stream" in value && value.stream !== undefined) {
    return toStdioOption(value.stream);
  }
  return "pipe";
};

const killWindowsTree = (pid: number, force = true): Promise<void> =>
  new Promise((resolve) => {
    const taskkillPath = join(
      process.env["SystemRoot"] || "C:\\Windows",
      "System32",
      "taskkill.exe",
    );
    const args = force ? ["/pid", String(pid), "/T", "/F"] : ["/pid", String(pid), "/T"];
    const killer = spawn(taskkillPath, args, {
      stdio: "ignore",
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      try {
        killer.kill();
      } catch {
        // ignore
      }
      resolve();
    }, 5000);
    killer.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    killer.once("error", () => {
      clearTimeout(timer);
      resolve();
    });
  });

const terminateSubprocess = (
  proc: NodeChild,
  isDone: () => boolean,
  signal: ChildProcess.Signal = "SIGTERM",
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.tryPromise({
    try: async () => {
      if (isDone() || proc.pid === undefined || proc.pid <= 0) return;
      if (process.platform === "win32") {
        await killWindowsTree(proc.pid, signal === "SIGKILL" || signal === "SIGTERM");
        return;
      }
      try {
        // Wake SIGSTOP-paused processes before sending SIGTERM so they don't ignore termination
        // and linger as orphans when the app exits or cancels before forceKillAfter.
        if (signal !== "SIGKILL") {
          try {
            process.kill(-proc.pid, "SIGCONT");
          } catch {
            try {
              proc.kill("SIGCONT");
            } catch {
              // Ignore if already exited.
            }
          }
        }
        // Kill the entire process group created via `detached: true` so child workers
        // (e.g. PyInstaller yt-dlp worker and spawned ffmpeg) don't survive cancellation.
        process.kill(-proc.pid, signal as NodeJS.Signals);
      } catch {
        try {
          proc.kill(signal as NodeJS.Signals);
        } catch {
          // Ignore if already exited.
        }
      }
    },
    catch: (cause) =>
      PlatformError.systemError({
        _tag: "Unknown",
        module: "ChildProcessSpawner",
        method: "kill",
        description: `Failed to kill child process ${proc.pid ?? "unknown"}`,
        cause,
      }),
  });

const toByteStream = (
  readable: Readable | null | undefined,
): Stream.Stream<Uint8Array, PlatformError.PlatformError> => {
  if (!readable) {
    return Stream.empty;
  }
  return Stream.fromReadableStream({
    evaluate: () => Readable.toWeb(readable) as unknown as ReadableStream<Uint8Array>,
    onError: (cause) =>
      PlatformError.systemError({
        _tag: "Unknown",
        module: "ChildProcessSpawner",
        method: "stream",
        description: "Failed reading child process stream",
        cause,
      }),
  });
};

const spawnStandard = (
  cmd: ChildProcess.StandardCommand,
): Effect.Effect<
  ChildProcessSpawner.ChildProcessHandle,
  PlatformError.PlatformError,
  import("effect").Scope.Scope
> =>
  Effect.gen(function* () {
    const args = cmd.args.map(resolveWord);
    if (cmd.command.includes("\0") || args.some((arg) => arg.includes("\0"))) {
      return yield* PlatformError.badArgument({
        module: "ChildProcessSpawner",
        method: "spawn",
        description: "Command or argument contains NUL byte",
      });
    }

    const stdinOption = toStdioOption(cmd.options.stdin);
    const stdoutOption = toStdioOption(cmd.options.stdout);
    const stderrOption = toStdioOption(cmd.options.stderr);
    const env = buildEnv(cmd.options);

    const handleState = yield* Effect.acquireRelease(
      Effect.try({
        try: () => {
          const proc = spawn(cmd.command, args, {
            cwd: cmd.options.cwd,
            env,
            stdio: [stdinOption, stdoutOption, stderrOption],
            windowsHide: cmd.options.windowsHide ?? true,
            detached: process.platform !== "win32",
          });

          let exited = false;
          let closed = false;
          let exitResult: { readonly code: number | null; readonly signal: NodeJS.Signals | null } =
            { code: null, signal: null };

          const exitPromise = new Promise<{
            readonly code: number | null;
            readonly signal: NodeJS.Signals | null;
          }>((resolve, reject) => {
            proc.once("exit", (code, signal) => {
              exited = true;
              exitResult = { code, signal };
            });
            proc.once("close", (code, signal) => {
              exited = true;
              closed = true;
              exitResult = { code: code ?? exitResult.code, signal: signal ?? exitResult.signal };
              resolve(exitResult);
            });
            proc.once("error", (err) => {
              exited = true;
              closed = true;
              reject(err);
            });
          });
          // Prevent unhandled rejection when a spawn error fires before callers await exitCode.
          void exitPromise.catch(() => undefined);

          return {
            proc,
            isExited: () => exited,
            isClosed: () => closed,
            exitPromise,
          };
        },
        catch: (cause) =>
          PlatformError.systemError({
            _tag: "Unknown",
            module: "ChildProcessSpawner",
            method: "spawn",
            description: `Failed to spawn command: ${cmd.command}`,
            cause,
          }),
      }),
      ({ proc, isExited, isClosed, exitPromise }) =>
        Effect.gen(function* () {
          // Even if the leader exited, a grandchild may still hold stdout/stderr open and block close.
          if (isClosed() || proc.pid === undefined || proc.pid <= 0) return;

          yield* terminateSubprocess(proc, isClosed, cmd.options.killSignal ?? "SIGTERM").pipe(
            Effect.ignore,
          );

          if (cmd.options.forceKillAfter !== undefined) {
            const timeoutMs = Duration.toMillis(
              Duration.fromInputUnsafe(cmd.options.forceKillAfter),
            );
            const finished = yield* Effect.raceFirst(
              Effect.promise(() =>
                exitPromise.then(
                  () => true,
                  () => true,
                ),
              ),
              Effect.sleep(Duration.millis(timeoutMs)).pipe(Effect.as(false)),
            );
            if (!finished) {
              yield* terminateSubprocess(proc, isClosed, "SIGKILL").pipe(Effect.ignore);
            }
          }
          // Close dangling stdio pipes if the leader already exited so `close` won't hang forever.
          if (isExited() && !isClosed()) {
            proc.stdout?.destroy();
            proc.stderr?.destroy();
            proc.stdin?.destroy();
          }
        }),
    );

    const { proc, isExited, exitPromise } = handleState;

    const waitForExit = Effect.tryPromise({
      try: () => exitPromise,
      catch: (cause) =>
        PlatformError.systemError({
          _tag: "Unknown",
          module: "ChildProcessSpawner",
          method: "exitCode",
          description: `Failed awaiting child process exit: ${cmd.command}`,
          cause,
        }),
    });

    const stdout = toByteStream(proc.stdout);
    const stderr = toByteStream(proc.stderr);
    const all = Stream.merge(stdout, stderr);

    const stdin: Sink.Sink<void, Uint8Array, never, PlatformError.PlatformError> = proc.stdin
      ? Sink.forEach<Uint8Array, void, PlatformError.PlatformError, never>((chunk) =>
          Effect.tryPromise({
            try: () =>
              new Promise<void>((resolve, reject) => {
                proc.stdin!.write(chunk, (error) => {
                  if (error) reject(error);
                  else resolve();
                });
              }),
            catch: (cause) =>
              PlatformError.systemError({
                _tag: "Unknown",
                module: "ChildProcessSpawner",
                method: "stdin",
                description: "Failed writing to child process stdin",
                cause,
              }),
          }),
        )
      : Sink.drain;

    const exitCode = Effect.map(waitForExit, ({ code }) => ChildProcessSpawner.ExitCode(code ?? 1));

    const exitStatus: Effect.Effect<ChildProcessSpawner.ExitStatus, PlatformError.PlatformError> =
      Effect.map(waitForExit, ({ code, signal }) =>
        signal
          ? ({ _tag: "Signaled", signal: signal as ChildProcess.Signal } as const)
          : ({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code ?? 1) } as const),
      );

    const isRunning = Effect.sync(() => !isExited() && proc.pid !== undefined);

    const kill = (options?: ChildProcess.KillOptions) =>
      Effect.gen(function* () {
        yield* terminateSubprocess(proc, isExited, options?.killSignal ?? "SIGTERM");
        if (options?.forceKillAfter !== undefined) {
          const timeoutMs = Duration.toMillis(Duration.fromInputUnsafe(options.forceKillAfter));
          const finished = yield* Effect.raceFirst(
            Effect.promise(() =>
              exitPromise.then(
                () => true,
                () => true,
              ),
            ),
            Effect.sleep(Duration.millis(timeoutMs)).pipe(Effect.as(false)),
          );
          if (!finished) {
            yield* terminateSubprocess(proc, isExited, "SIGKILL");
          }
        }
      });

    const unref: ChildProcessSpawner.ChildProcessHandle["unref"] = Effect.sync(() => {
      proc.unref();
      return Effect.sync(() => {
        proc.ref();
      }) as ChildProcessSpawner.Reref;
    });

    return ChildProcessSpawner.makeHandle({
      pid: ChildProcessSpawner.ProcessId(proc.pid ?? 0),
      exitCode,
      exitStatus,
      isRunning,
      kill,
      stdin,
      stdout,
      stderr,
      all,
      getInputFd: () => Sink.drain,
      getOutputFd: () => Stream.empty,
      unref,
    });
  });

const spawnCommand: ChildProcessSpawner.ChildProcessSpawner["Service"]["spawn"] = (command) => {
  if (command._tag === "StandardCommand") {
    return spawnStandard(command);
  }
  return Effect.fail(
    PlatformError.badArgument({
      module: "ChildProcessSpawner",
      method: "spawn",
      description: "PipedCommand is not supported by NodeChildProcessSpawner",
    }),
  );
};

export const NodeChildProcessSpawnerLayer: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner> =
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(spawnCommand));
