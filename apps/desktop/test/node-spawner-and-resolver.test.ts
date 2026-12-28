import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { Deferred, Effect, Exit, Fiber, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BinaryResolver } from "../src/main/services/BinaryResolver.ts";
import { NodeChildProcessSpawnerLayer } from "../src/main/services/NodeChildProcessSpawner.ts";

describe("NodeChildProcessSpawner and BinaryResolver", () => {
  const tempDirs: string[] = [];

  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "grabbr-infra-test-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("runs a command and collects lines and exit code", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const lines = yield* spawner.lines(
          ChildProcess.make("bun", ["-e", "console.log('first'); console.log('second');"]),
        );
        const exitCode = yield* spawner.exitCode(
          ChildProcess.make("bun", ["-e", "process.exit(0)"]),
        );
        return { lines, exitCode };
      }).pipe(Effect.provide(NodeChildProcessSpawnerLayer)),
    );

    expect(result.lines).toEqual(["first", "second"]);
    expect(result.exitCode).toBe(ChildProcessSpawner.ExitCode(0));
  });

  test("terminates spawned process when fiber is interrupted", async () => {
    let spawnedPid = 0;

    await Effect.runPromise(
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const fiber = yield* Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(
              ChildProcess.make("bun", [
                "-e",
                "console.log('ready'); setInterval(() => {}, 1000);",
              ]),
            );
            spawnedPid = handle.pid;
            yield* handle.stdout.pipe(
              Stream.decodeText(),
              Stream.splitLines,
              Stream.take(1),
              Stream.runDrain,
            );
            return yield* handle.exitCode;
          }),
        ).pipe(Effect.forkChild);

        while (spawnedPid === 0) {
          yield* Effect.sleep("10 millis");
        }
        yield* Effect.sleep("20 millis");
        yield* Fiber.interrupt(fiber);
      }).pipe(Effect.provide(NodeChildProcessSpawnerLayer)),
    );

    await Bun.sleep(50);
    let alive = true;
    try {
      process.kill(spawnedPid, 0);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
  });

  test("skips partial FFmpeg installs in PATH and shared directories", async () => {
    const userDataDir = makeTempDir();
    const ffmpegBinDir = makeTempDir();
    const resourcesDir = makeTempDir();
    const bin = join(resourcesDir, "bin");
    const partial = makeTempDir();
    const ext = process.platform === "win32" ? ".exe" : "";
    mkdirSync(bin);
    const writeTool = (dir: string, name: string) => {
      const path = join(dir, name + ext);
      writeFileSync(path, name, { mode: 0o755 });
      return path;
    };
    writeTool(bin, "yt-dlp");
    const ffmpeg = writeTool(bin, "ffmpeg");
    const ffprobe = writeTool(bin, "ffprobe");
    writeTool(ffmpegBinDir, "ffmpeg");
    writeTool(partial, "ffprobe");
    const layer = BinaryResolver.makeLayerNoDeps({ userDataDir, ffmpegBinDir, resourcesDir });
    const originalPath = process.env["PATH"];
    try {
      for (const path of [[partial, bin], [partial], [ffmpegBinDir, partial]]) {
        process.env["PATH"] = path.join(delimiter);
        const pair = await Effect.runPromise(
          BinaryResolver.use((r) => r.paths).pipe(Effect.provide(layer)),
        );
        expect(pair).toMatchObject({ ffmpeg, ffprobe });
      }
    } finally {
      process.env["PATH"] = originalPath;
    }
  });

  test("BinaryResolver resolves userData/bin ahead of resourcesDir and fails when missing", async () => {
    const rootDir = makeTempDir();
    const userDataDir = join(rootDir, "userData");
    const resourcesDir = join(rootDir, "resources");
    const userBinDir = join(userDataDir, "bin");
    const resBinDir = join(resourcesDir, "app.asar.unpacked", "bin");
    mkdirSync(userBinDir, { recursive: true });
    mkdirSync(resBinDir, { recursive: true });

    const ext = process.platform === "win32" ? ".exe" : "";
    const userYtDlp = join(userBinDir, `yt-dlp${ext}`);
    const resYtDlp = join(resBinDir, `yt-dlp${ext}`);
    const resFfmpeg = join(resBinDir, `ffmpeg${ext}`);
    const resFfprobe = join(resBinDir, `ffprobe${ext}`);
    writeFileSync(userYtDlp, "user");
    writeFileSync(resYtDlp, "res");
    writeFileSync(resFfmpeg, "ffmpeg");
    writeFileSync(resFfprobe, "ffprobe");
    if (process.platform !== "win32") {
      for (const file of [userYtDlp, resYtDlp, resFfmpeg, resFfprobe]) {
        chmodSync(file, 0o755);
      }
    }

    const layer = BinaryResolver.makeLayerNoDeps({
      userDataDir,
      resourcesDir,
      ffmpegBinDir: join(rootDir, "empty-shared-ffmpeg"),
    });

    const originalPath = process.env["PATH"];
    process.env["PATH"] = join(rootDir, "empty-path");
    try {
      const resolved = await Effect.runPromise(
        Effect.gen(function* () {
          const resolver = yield* BinaryResolver;
          return yield* resolver.paths;
        }).pipe(Effect.provide(layer)),
      );

      expect(resolved.ytDlp).toBe(userYtDlp);
      expect(resolved.ffmpeg).toBe(resFfmpeg);
      expect(resolved.ffprobe).toBe(resFfprobe);

      // Saved toolchain.json takes priority over PATH and resourcesDir for ffmpeg/ffprobe.
      const customDir = join(rootDir, "custom-ffmpeg");
      mkdirSync(customDir, { recursive: true });
      const customFfmpeg = join(customDir, `ffmpeg${ext}`);
      const customFfprobe = join(customDir, `ffprobe${ext}`);
      writeFileSync(customFfmpeg, "custom-ffmpeg");
      writeFileSync(customFfprobe, "custom-ffprobe");
      if (process.platform !== "win32") {
        chmodSync(customFfmpeg, 0o755);
        chmodSync(customFfprobe, 0o755);
      }
      writeFileSync(
        join(userDataDir, "toolchain.json"),
        JSON.stringify({ ffmpegPath: customFfmpeg, ffprobePath: customFfprobe }),
      );

      const resolvedCustom = await Effect.runPromise(
        Effect.gen(function* () {
          const resolver = yield* BinaryResolver;
          return yield* resolver.paths;
        }).pipe(Effect.provide(layer)),
      );
      expect(resolvedCustom.ffmpeg).toBe(customFfmpeg);
      expect(resolvedCustom.ffprobe).toBe(customFfprobe);
      expect(resolvedCustom.ytDlp).toBe(userYtDlp);

      const missingExit = await Effect.runPromiseExit(
        BinaryResolver.use((r) => r.resolveBinary("definitely-not-installed-binary-xyz")).pipe(
          Effect.provide(layer),
        ),
      );
      expect(Exit.isFailure(missingExit)).toBe(true);
    } finally {
      process.env["PATH"] = originalPath;
    }
  });

  if (process.platform !== "win32") {
    test("NodeChildProcessSpawner terminates SIGSTOP-paused processes without waiting for SIGKILL", async () => {
      let spawnedPid = 0;
      const started = Deferred.makeUnsafe<void>();

      const elapsedMs = await Effect.runPromise(
        Effect.gen(function* () {
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const fiber = yield* Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(
                ChildProcess.make(
                  "bun",
                  ["-e", "console.log('ready'); setInterval(() => {}, 1000);"],
                  { forceKillAfter: "5 seconds" },
                ),
              );
              spawnedPid = handle.pid;
              yield* handle.stdout.pipe(
                Stream.decodeText(),
                Stream.splitLines,
                Stream.take(1),
                Stream.runDrain,
              );
              Deferred.doneUnsafe(started, Effect.succeed(void 0));
              return yield* handle.exitCode;
            }),
          ).pipe(Effect.forkChild);

          yield* Deferred.await(started);
          process.kill(-spawnedPid, "SIGSTOP");
          const t0 = Date.now();
          yield* Fiber.interrupt(fiber);
          return Date.now() - t0;
        }).pipe(Effect.provide(NodeChildProcessSpawnerLayer)),
      );

      expect(elapsedMs).toBeLessThan(1500);
      await Bun.sleep(50);
      let alive = true;
      try {
        process.kill(spawnedPid, 0);
      } catch {
        alive = false;
      }
      expect(alive).toBe(false);
    });
  }
});
