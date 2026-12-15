import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { MediaTypeEnum } from "@grabbr/shared/preferences";
import { Deferred, Effect, Fiber, Layer, Queue, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { makeCoreAppLayer } from "../src/runtime.ts";
import { BinaryResolver } from "../src/services/BinaryResolver.ts";
import { DesktopBridge } from "../src/services/DesktopBridge.ts";
import { type DownloadEvent, DownloadEvents } from "../src/services/DownloadEvents.ts";
import { DownloadManager } from "../src/services/DownloadManager.ts";
import { PreferencesRepository } from "../src/services/PreferencesRepository.ts";
import { SystemEncoders } from "../src/services/SystemEncoders.ts";
import { YtDlpService } from "../src/services/YtDlpService.ts";

const makeTestDeps = (
  spawnHandler: ChildProcessSpawner.ChildProcessSpawner["Service"]["spawn"],
) => {
  const spawnerLayer = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
    ChildProcessSpawner.make(spawnHandler),
  );
  const binaryResolverLayer = Layer.succeed(BinaryResolver)(
    BinaryResolver.of({
      paths: Effect.succeed({
        ytDlp: "/mock/yt-dlp",
        ffmpeg: "/mock/ffmpeg",
        ffprobe: "/mock/ffprobe",
      }),
      resolveBinary: (name) => Effect.succeed(`/mock/${name}`),
    }),
  );
  const desktopBridgeLayer = Layer.succeed(DesktopBridge)(
    DesktopBridge.of({
      selectFolder: Effect.succeed(null),
      selectFile: () => Effect.succeed(null),
      showItemInFolder: () => Effect.void,
      openExternalUrl: () => Effect.void,
      applyUpdate: Effect.void,
      getLocalVersion: Effect.succeed("0.3.0-test"),
      getLocalChannel: Effect.succeed("dev"),
      startAutoUpdater: () => Effect.void,
    }),
  );

  const systemEncodersLayer = Layer.succeed(SystemEncoders)(
    SystemEncoders.of({
      detectSupportedEncoders: Effect.succeed([FFmpegEncoderEnum.CPU]),
    }),
  );

  return makeCoreAppLayer({
    dbPath: ":memory:",
    spawnerLayer,
    binaryResolverLayer,
    desktopBridgeLayer,
    systemEncodersLayer,
  });
};

const encode = (text: string) => new TextEncoder().encode(text);

describe("YtDlpService and DownloadManager", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("YtDlpService checks version and parses update status", async () => {
    let calls = 0;
    const layer = makeTestDeps((command) => {
      calls++;
      const args = command._tag === "StandardCommand" ? command.args : [];
      const isVersion = args.includes("--version");
      const output = isVersion ? "2026.05.01\n" : "yt-dlp is up to date (2026.05.01)\n";

      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(100 + calls),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(encode(output)),
          stderr: Stream.empty,
          all: Stream.make(encode(output)),
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    const result = await Effect.runPromise(
      YtDlpService.use((ytdlp) => ytdlp.update).pipe(Effect.provide(layer)),
    );

    expect(result).toEqual({
      alreadyLatest: true,
      version: "2026.05.01",
    });
  });

  test("DownloadManager emits error for invalid URLs and missing cookies", async () => {
    const layer = makeTestDeps(() => Effect.die("Should not spawn"));

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];

        const collector = yield* bus.subscribe.pipe(
          Stream.take(2),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        yield* manager.startDownload("https://invalid-host.example/video");

        yield* prefs.set("base.filesystem.cookies", "/nonexistent/cookies.txt");
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");

        yield* Fiber.join(collector);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(events[0]?._tag).toBe("DownloadError");
    expect(events[0]?._tag === "DownloadError" ? events[0].name : "").toBe("Invalid URL");
    expect(events[1]?._tag).toBe("DownloadError");
    expect(events[1]?._tag === "DownloadError" ? events[1].name : "").toBe(
      "Cookies file not found",
    );
  });

  test("DownloadManager completes download and preserves cookies.txt for the session", async () => {
    const dir = mkdtempSync(join(tmpdir(), "grabbr-dl-test-"));
    tempDirs.push(dir);
    const cookiesPath = join(dir, "cookies.txt");
    writeFileSync(cookiesPath, "# Netscape HTTP Cookie File\n");

    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(42),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(
            encode(
              "before_dl:Rick Astley|https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg|213|3433744\nprogress:1716872|3433744|6500000|1\nafter_move:/tmp/Rick_Astley.mp3\n",
            ),
          ),
          stderr: Stream.empty,
          all: Stream.make(
            encode(
              "before_dl:Rick Astley|https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg|213|3433744\nprogress:1716872|3433744|6500000|1\nafter_move:/tmp/Rick_Astley.mp3\n",
            ),
          ),
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      ),
    );

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];

        yield* prefs.set("base.filesystem.cookies", cookiesPath);
        yield* prefs.set("base.filesystem.output", dir);

        const collector = yield* bus.subscribe.pipe(
          Stream.take(4),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Fiber.join(collector);
        // Allow ensuring cleanup to settle
        yield* Effect.yieldNow;
        const cookiesAfter = yield* prefs.get("base.filesystem.cookies");
        return { collected, cookiesAfter };
      }).pipe(Effect.provide(layer)),
    );

    expect(events.collected.map((e) => e._tag)).toEqual([
      "DownloadInit",
      "DownloadStart",
      "DownloadProgress",
      "DownloadComplete",
    ]);
    expect(events.collected[1]?._tag === "DownloadStart" ? events.collected[1].thumbnail : "").toBe(
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    );
    expect(events.collected[1]?._tag === "DownloadStart" ? events.collected[1].totalBytes : 0).toBe(
      3433744,
    );
    expect(
      events.collected[2]?._tag === "DownloadProgress" ? events.collected[2].downloadedBytes : 0,
    ).toBe(1716872);
    expect(
      events.collected[3]?._tag === "DownloadComplete" ? events.collected[3].filePath : "",
    ).toBe("/tmp/Rick_Astley.mp3");
    expect(existsSync(cookiesPath)).toBe(true);
    expect(events.cookiesAfter).toBe(cookiesPath);
  });

  test("DownloadManager interrupts running download and kills process on cancelDownload", async () => {
    let killed = false;
    const started = Deferred.makeUnsafe<void>();

    const layer = makeTestDeps(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const gate = Deferred.makeUnsafe<void>();
          return {
            gate,
            handle: ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(99),
              exitCode: Deferred.await(gate).pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
              exitStatus: Deferred.await(gate).pipe(
                Effect.as({
                  _tag: "Exited" as const,
                  code: ChildProcessSpawner.ExitCode(0),
                }),
              ),
              isRunning: Effect.succeed(true),
              kill: () =>
                Effect.sync(() => {
                  killed = true;
                  Deferred.doneUnsafe(gate, Effect.succeed(void 0));
                }),
              stdin: Sink.drain,
              stdout: Stream.fromEffect(
                Effect.sync(() => {
                  Deferred.doneUnsafe(started, Effect.succeed(void 0));
                  return encode("before_dl:Long Video|NA|NA|NA\n");
                }),
              ).pipe(Stream.concat(Stream.never)),
              stderr: Stream.empty,
              all: Stream.never,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
              unref: Effect.succeed(Effect.void),
            }),
          };
        }),
        ({ handle }) => handle.kill().pipe(Effect.ignore),
      ).pipe(Effect.map(({ handle }) => handle)),
    );

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const queue = yield* Queue.unbounded<DownloadEvent>();

        const collector = yield* bus.subscribe.pipe(
          Stream.take(3),
          Stream.runForEach((e) => Queue.offer(queue, e)),
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        const id = yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Deferred.await(started);
        // Yield briefly so DownloadStart is published before cancelling
        yield* Effect.sleep("20 millis");
        yield* manager.cancelDownload(id);
        yield* Fiber.join(collector);

        return yield* Queue.takeAll(queue);
      }).pipe(Effect.provide(layer)),
    );

    expect(killed).toBe(true);
    expect(events.map((e) => e._tag)).toEqual(["DownloadInit", "DownloadStart", "DownloadCancel"]);
  });

  test("DownloadManager emits DownloadError with stderr details on non-zero exit", async () => {
    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(77),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
          exitStatus: Effect.succeed({
            _tag: "Exited",
            code: ChildProcessSpawner.ExitCode(1),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(encode("before_dl:Broken Video|NA|NA|NA\n")),
          stderr: Stream.make(encode("ERROR: Video unavailable\nWARNING: Trailing warning line\n")),
          all: Stream.make(encode("Broken Video\nERROR: Video unavailable\n")),
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      ),
    );

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const collected: DownloadEvent[] = [];

        const collector = yield* bus.subscribe.pipe(
          Stream.take(3),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Fiber.join(collector);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(events.map((e) => e._tag)).toEqual(["DownloadInit", "DownloadStart", "DownloadError"]);
    expect(events[2]?._tag === "DownloadError" ? events[2].msg : "").toBe(
      "ERROR: Video unavailable",
    );
  });

  test("DownloadManager runs at most 3 downloads concurrently", async () => {
    let spawned = 0;
    const gates: Array<Deferred.Deferred<void>> = [];

    const layer = makeTestDeps(() =>
      Effect.sync(() => {
        spawned++;
        const gate = Deferred.makeUnsafe<void>();
        gates.push(gate);
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(1000 + spawned),
          exitCode: Deferred.await(gate).pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
          exitStatus: Deferred.await(gate).pipe(
            Effect.as({
              _tag: "Exited" as const,
              code: ChildProcessSpawner.ExitCode(0),
            }),
          ),
          isRunning: Effect.succeed(true),
          kill: () =>
            Effect.sync(() => {
              Deferred.doneUnsafe(gate, Effect.succeed(void 0));
            }),
          stdin: Sink.drain,
          stdout: Stream.make(encode("before_dl:Limit Test|NA|NA|NA\n")).pipe(
            Stream.concat(Stream.never),
          ),
          stderr: Stream.empty,
          all: Stream.never,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        });
      }),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const ids: string[] = [];
        for (let i = 0; i < 4; i++) {
          ids.push(yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
        }

        yield* Effect.sleep("150 millis");
        expect(spawned).toBe(3);

        yield* manager.cancelDownload(ids[0]!);
        yield* Effect.sleep("150 millis");
        expect(spawned).toBe(4);

        for (const id of ids.slice(1)) {
          yield* manager.cancelDownload(id);
        }
        yield* Effect.sleep("50 millis");
      }).pipe(Effect.provide(layer)),
    );
  });

  test("DownloadManager snapshots preferences when queueing downloads", async () => {
    const spawnedArgs: string[][] = [];
    const gates: Array<Deferred.Deferred<void>> = [];

    const layer = makeTestDeps((command) =>
      Effect.sync(() => {
        const args = command._tag === "StandardCommand" ? command.args.map(String) : [];
        spawnedArgs.push(args);
        const gate = Deferred.makeUnsafe<void>();
        gates.push(gate);
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(2000 + spawnedArgs.length),
          exitCode: Deferred.await(gate).pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
          exitStatus: Deferred.await(gate).pipe(
            Effect.as({
              _tag: "Exited" as const,
              code: ChildProcessSpawner.ExitCode(0),
            }),
          ),
          isRunning: Effect.succeed(true),
          kill: () =>
            Effect.sync(() => {
              Deferred.doneUnsafe(gate, Effect.succeed(void 0));
            }),
          stdin: Sink.drain,
          stdout: Stream.make(encode("before_dl:Queued Test|NA|NA|NA\n")).pipe(
            Stream.concat(Stream.never),
          ),
          stderr: Stream.empty,
          all: Stream.never,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        });
      }),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const ids: string[] = [];

        // Fill all 3 concurrent slots with audio downloads.
        for (let i = 0; i < 3; i++) {
          ids.push(yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
        }

        // Queue a 4th download while still in audio mode, then switch to video before its slot frees.
        ids.push(yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
        yield* prefs.set("type", MediaTypeEnum.VIDEO);

        yield* Effect.sleep("100 millis");
        expect(spawnedArgs).toHaveLength(3);

        yield* manager.cancelDownload(ids[0]!);
        yield* Effect.sleep("100 millis");
        expect(spawnedArgs).toHaveLength(4);
        expect(spawnedArgs[3]).toContain("--extract-audio");

        for (const id of ids.slice(1)) {
          yield* manager.cancelDownload(id);
        }
        yield* Effect.sleep("50 millis");
      }).pipe(Effect.provide(layer)),
    );
  });
});
