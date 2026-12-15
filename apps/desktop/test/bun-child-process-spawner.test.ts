import { describe, expect, test } from "bun:test";

import { Effect, Fiber, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BunChildProcessSpawnerLayer } from "../src/services/BunChildProcessSpawner.ts";

describe("BunChildProcessSpawner", () => {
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
      }).pipe(Effect.provide(BunChildProcessSpawnerLayer)),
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
      }).pipe(Effect.provide(BunChildProcessSpawnerLayer)),
    );

    // Give OS a brief moment to reap the terminated child process
    await Bun.sleep(50);
    let alive = true;
    try {
      process.kill(spawnedPid, 0);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
  });
});
