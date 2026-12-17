import { Duration, Effect, Layer, PlatformError, Redacted, Sink, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const resolveWord = (word: string | Redacted.Redacted<string>): string =>
  Redacted.isRedacted(word) ? Redacted.value(word) : word;

const buildEnv = (
  options: ChildProcess.CommandOptions,
): Record<string, string | undefined> | undefined => {
  if (!options.env && options.extendEnv !== false) {
    return undefined;
  }

  const baseEnv: Record<string, string | undefined> =
    options.extendEnv === true ? { ...process.env } : {};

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

const toStdioInput = (
  stdin: ChildProcess.CommandOptions["stdin"],
): "pipe" | "inherit" | "ignore" | number | undefined => {
  if (!stdin) return "pipe";
  if (typeof stdin === "number") return stdin;
  if (typeof stdin === "string") {
    return stdin === "overlapped" ? "pipe" : stdin;
  }
  if ("stream" in stdin) {
    return toStdioInput(stdin.stream);
  }
  return "pipe";
};

const toStdioOutput = (
  output: ChildProcess.CommandOptions["stdout"] | ChildProcess.CommandOptions["stderr"],
): "pipe" | "inherit" | "ignore" | number => {
  if (!output) return "pipe";
  if (typeof output === "number") return output;
  if (typeof output === "string") {
    return output === "overlapped" ? "pipe" : output;
  }
  if ("stream" in output && output.stream !== undefined) {
    return toStdioOutput(output.stream);
  }
  return "pipe";
};

const terminateSubprocess = (
  proc: Bun.Subprocess<
    "pipe" | "inherit" | "ignore" | number,
    "pipe" | "inherit" | "ignore" | number,
    "pipe" | "inherit" | "ignore" | number
  >,
  signal: ChildProcess.Signal = "SIGTERM",
): Effect.Effect<void, PlatformError.PlatformError> =>
  Effect.tryPromise({
    try: async () => {
      if (proc.exitCode !== null || proc.killed) return;
      if (process.platform === "win32") {
        const killer = Bun.spawn(["taskkill", "/pid", String(proc.pid), "/T", "/F"], {
          stdout: "ignore",
          stderr: "ignore",
          windowsHide: true,
        });
        await killer.exited;
      } else {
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
          proc.kill(signal as NodeJS.Signals);
        }
      }
    },
    catch: (cause) =>
      PlatformError.systemError({
        _tag: "Unknown",
        module: "ChildProcessSpawner",
        method: "kill",
        description: `Failed to kill child process ${proc.pid}`,
        cause,
      }),
  });

const spawnStandard = (
  cmd: ChildProcess.StandardCommand,
): Effect.Effect<
  ChildProcessSpawner.ChildProcessHandle,
  PlatformError.PlatformError,
  import("effect").Scope.Scope
> =>
  Effect.gen(function* () {
    const argv = [cmd.command, ...cmd.args.map(resolveWord)];
    const hasNul = argv.some((arg) => arg.includes("\0"));
    if (hasNul) {
      return yield* PlatformError.badArgument({
        module: "ChildProcessSpawner",
        method: "spawn",
        description: "Command or argument contains NUL byte",
      });
    }

    const stdinOption = toStdioInput(cmd.options.stdin);
    const stdoutOption = toStdioOutput(cmd.options.stdout);
    const stderrOption = toStdioOutput(cmd.options.stderr);
    const env = buildEnv(cmd.options);

    const proc = yield* Effect.acquireRelease(
      Effect.try({
        try: () =>
          Bun.spawn(argv, {
            cwd: cmd.options.cwd,
            env,
            stdin: stdinOption,
            stdout: stdoutOption,
            stderr: stderrOption,
            windowsHide: cmd.options.windowsHide ?? true,
            detached: process.platform !== "win32",
          }),
        catch: (cause) =>
          PlatformError.systemError({
            _tag: "Unknown",
            module: "ChildProcessSpawner",
            method: "spawn",
            description: `Failed to spawn command: ${cmd.command}`,
            cause,
          }),
      }),
      (subprocess) =>
        Effect.gen(function* () {
          if (subprocess.exitCode !== null || subprocess.killed) return;

          yield* terminateSubprocess(subprocess, cmd.options.killSignal ?? "SIGTERM").pipe(
            Effect.ignore,
          );

          if (cmd.options.forceKillAfter !== undefined) {
            const timeoutMs = Duration.toMillis(
              Duration.fromInputUnsafe(cmd.options.forceKillAfter),
            );
            const exited = yield* Effect.raceFirst(
              Effect.promise(() => subprocess.exited).pipe(Effect.as(true)),
              Effect.sleep(Duration.millis(timeoutMs)).pipe(Effect.as(false)),
            );
            if (!exited) {
              yield* terminateSubprocess(subprocess, "SIGKILL").pipe(Effect.ignore);
            }
          }
        }),
    );

    const toStream = (
      readable: ReadableStream<Uint8Array<ArrayBuffer>> | number | undefined | null,
    ): Stream.Stream<Uint8Array, PlatformError.PlatformError> => {
      if (!readable || typeof readable === "number") {
        return Stream.empty;
      }
      return Stream.fromReadableStream({
        evaluate: () => readable,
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

    const stdout = toStream(proc.stdout);
    const stderr = toStream(proc.stderr);
    const all = Stream.merge(stdout, stderr);

    const stdin: Sink.Sink<void, Uint8Array, never, PlatformError.PlatformError> =
      proc.stdin && typeof proc.stdin !== "number"
        ? Sink.forEach<Uint8Array, void, PlatformError.PlatformError, never>((chunk) =>
            Effect.try({
              try: () => {
                (proc.stdin as Bun.FileSink).write(chunk);
              },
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

    const exitCode = Effect.tryPromise({
      try: async () => ChildProcessSpawner.ExitCode(await proc.exited),
      catch: (cause) =>
        PlatformError.systemError({
          _tag: "Unknown",
          module: "ChildProcessSpawner",
          method: "exitCode",
          description: "Failed awaiting child process exit",
          cause,
        }),
    });

    const exitStatus: Effect.Effect<ChildProcessSpawner.ExitStatus, PlatformError.PlatformError> =
      Effect.map(exitCode, (code) =>
        proc.signalCode && typeof proc.signalCode === "string"
          ? ({ _tag: "Signaled", signal: proc.signalCode as ChildProcess.Signal } as const)
          : ({ _tag: "Exited", code } as const),
      );

    const isRunning = Effect.sync(() => proc.exitCode === null && !proc.killed);

    const kill = (options?: ChildProcess.KillOptions) =>
      Effect.gen(function* () {
        yield* terminateSubprocess(proc, options?.killSignal ?? "SIGTERM");
        if (options?.forceKillAfter !== undefined) {
          const timeoutMs = Duration.toMillis(Duration.fromInputUnsafe(options.forceKillAfter));
          const exited = yield* Effect.raceFirst(
            Effect.promise(() => proc.exited).pipe(Effect.as(true)),
            Effect.sleep(Duration.millis(timeoutMs)).pipe(Effect.as(false)),
          );
          if (!exited) {
            yield* terminateSubprocess(proc, "SIGKILL");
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
      pid: ChildProcessSpawner.ProcessId(proc.pid),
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
      description: "PipedCommand is not supported by BunChildProcessSpawner",
    }),
  );
};

export const BunChildProcessSpawnerLayer: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner> =
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(ChildProcessSpawner.make(spawnCommand));
