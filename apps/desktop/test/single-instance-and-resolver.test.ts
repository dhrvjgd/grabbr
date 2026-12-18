import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Cause, Deferred, Effect, Exit, Fiber, Layer, Option, Path, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { SingleInstanceError } from "../src/errors.ts";
import { BinaryResolver } from "../src/services/BinaryResolver.ts";
import { BunChildProcessSpawnerLayer } from "../src/services/BunChildProcessSpawner.ts";
import { acquireSingleInstanceLock } from "../src/services/SingleInstance.ts";

describe("SingleInstance, BinaryResolver, and paused process termination", () => {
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

  test("acquireSingleInstanceLock wakes existing instance and rejects second launch", async () => {
    const userDataDir = makeTempDir();
    let focusedCount = 0;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* acquireSingleInstanceLock(userDataDir, {
            onFocus: () => {
              focusedCount += 1;
            },
          });

          const secondExit = yield* Effect.scoped(acquireSingleInstanceLock(userDataDir)).pipe(
            Effect.exit,
          );

          expect(Exit.isFailure(secondExit)).toBe(true);
          if (Exit.isFailure(secondExit)) {
            const errOpt = Cause.findErrorOption(secondExit.cause);
            expect(Option.isSome(errOpt) && errOpt.value instanceof SingleInstanceError).toBe(true);
          }
          expect(focusedCount).toBe(1);
        }),
      ),
    );

    // Lock was released cleanly when scope closed, so a fresh instance can acquire it.
    await Effect.runPromise(Effect.scoped(acquireSingleInstanceLock(userDataDir)));
  });

  test("acquireSingleInstanceLock replaces stale lock even when PID exists", async () => {
    const userDataDir = makeTempDir();
    const lockFile = join(userDataDir, "single-instance.lock");
    // Simulate PID reuse where PID 1 (init/systemd) is alive, but no IPC server owns the port.
    writeFileSync(lockFile, JSON.stringify({ pid: 1, port: 1, secret: "stale-secret" }));

    await Effect.runPromise(Effect.scoped(acquireSingleInstanceLock(userDataDir)));
  });

  test("BinaryResolver resolves userData/bin ahead of resourcesDir and fails when missing", async () => {
    const rootDir = makeTempDir();
    const userDataDir = join(rootDir, "userData");
    const resourcesDir = join(rootDir, "resources");
    const userBinDir = join(userDataDir, "bin");
    const resBinDir = join(resourcesDir, "app", "bin");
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

    const layer = BinaryResolver.makeLayerNoDeps({ userDataDir, resourcesDir }).pipe(
      Layer.provide(Path.layer),
    );

    const resolved = await Effect.runPromise(
      Effect.gen(function* () {
        const resolver = yield* BinaryResolver;
        return yield* resolver.paths;
      }).pipe(Effect.provide(layer)),
    );

    expect(resolved.ytDlp).toBe(userYtDlp);
    expect(resolved.ffmpeg).toBe(resFfmpeg);
    expect(resolved.ffprobe).toBe(resFfprobe);

    const missingExit = await Effect.runPromiseExit(
      BinaryResolver.use((r) => r.resolveBinary("definitely-not-installed-binary-xyz")).pipe(
        Effect.provide(layer),
      ),
    );
    expect(Exit.isFailure(missingExit)).toBe(true);
  });

  if (process.platform !== "win32") {
    test("BunChildProcessSpawner terminates SIGSTOP-paused processes without waiting for SIGKILL", async () => {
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
        }).pipe(Effect.provide(BunChildProcessSpawnerLayer)),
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
