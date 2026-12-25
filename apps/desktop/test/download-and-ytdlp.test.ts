import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { MediaTypeEnum } from "@grabbr/shared/preferences";
import { Deferred, Effect, Fiber, Layer, Queue, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { BinaryNotFoundError } from "../src/main/errors.ts";
import { makeCoreAppLayer } from "../src/main/runtime.ts";
import { BinaryResolver } from "../src/main/services/BinaryResolver.ts";
import { BinarySetup } from "../src/main/services/BinarySetup.ts";
import { DesktopBridge } from "../src/main/services/DesktopBridge.ts";
import { type DownloadEvent, DownloadEvents } from "../src/main/services/DownloadEvents.ts";
import {
  DownloadManager,
  friendlyDownloadError,
  parseFfmpegProgressBlock,
} from "../src/main/services/DownloadManager.ts";
import { NodeChildProcessSpawnerLayer } from "../src/main/services/NodeChildProcessSpawner.ts";
import { PreferencesRepository } from "../src/main/services/PreferencesRepository.ts";
import { SystemEncoders } from "../src/main/services/SystemEncoders.ts";
import { YtDlpService } from "../src/main/services/YtDlpService.ts";

const makeTestDeps = (
  spawnHandler: ChildProcessSpawner.ChildProcessSpawner["Service"]["spawn"],
  options?: {
    readonly checkOnline?: (probeUrl: string) => Effect.Effect<boolean>;
    readonly pauseViaInterrupt?: boolean;
  },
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
      pickFfmpegInstallDir: () => Effect.succeed(null),
      pickExistingFfmpeg: () => Effect.succeed(null),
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

  const binarySetupLayer = Layer.succeed(BinarySetup)(
    BinarySetup.of({
      getStatus: Effect.succeed({ ffmpeg: true, ytDlp: true }),
      getFfmpegVersion: Effect.succeed("7.1"),
      setupFfmpeg: () => Effect.void,
      setupYtDlp: Effect.void,
      useExistingFfmpeg: () =>
        Effect.succeed({ ffmpeg: true, ytDlp: true, ffmpegSource: "custom" }),
      cleanupLegacyFfmpeg: Effect.void,
      removeDownloadedBinaries: Effect.succeed({
        ffmpeg: false,
        ytDlp: false,
        managedBinariesSizeBytes: 0,
      }),
      subscribeProgress: Stream.empty,
    }),
  );

  return makeCoreAppLayer({
    dbPath: ":memory:",
    spawnerLayer,
    binaryResolverLayer,
    binarySetupLayer,
    desktopBridgeLayer,
    systemEncodersLayer,
    checkOnline: options?.checkOnline ?? (() => Effect.succeed(true)),
    pauseViaInterrupt: options?.pauseViaInterrupt,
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

  test("DownloadManager emits error for invalid URLs, missing output dir, and missing cookies", async () => {
    const layer = makeTestDeps(() => Effect.die("Should not spawn"));

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];

        const collector = yield* bus.subscribe.pipe(
          Stream.take(3),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        yield* manager.startDownload("https://invalid-host.example/video");

        // Missing output directory
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");

        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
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
      "Download folder not set",
    );
    expect(events[2]?._tag).toBe("DownloadError");
    expect(events[2]?._tag === "DownloadError" ? events[2].name : "").toBe(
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
        const prefs = yield* PreferencesRepository;
        const queue = yield* Queue.unbounded<DownloadEvent>();

        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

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
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];

        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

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
    // Raw yt-dlp stderr is mapped to a friendly message (non-custom mode).
    expect(events[2]?._tag === "DownloadError" ? events[2].msg : "").toBe(
      "This video is unavailable — it may have been deleted, made private, or blocked in your region.",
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
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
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

  test("DownloadManager pauses a queued download before it spawns and resumes it", async () => {
    let spawned = 0;
    const gates: Array<Deferred.Deferred<void>> = [];

    const layer = makeTestDeps(() =>
      Effect.sync(() => {
        spawned++;
        const gate = Deferred.makeUnsafe<void>();
        gates.push(gate);
        return ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(2000 + spawned),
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

    const collected = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const events: DownloadEvent[] = [];

        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        const collector = yield* bus.subscribe.pipe(
          Stream.take(11),
          Stream.runForEach((e) => Effect.sync(() => events.push(e))),
          Effect.forkChild,
        );
        yield* Effect.yieldNow;

        const ids: string[] = [];
        for (let i = 0; i < 4; i++) {
          ids.push(yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
        }
        yield* Effect.sleep("150 millis");
        expect(spawned).toBe(3);

        // Pause the still-queued 4th download, then free a slot: it must
        // not spawn while paused.
        yield* manager.pauseDownload(ids[3]!);
        yield* Effect.sleep("50 millis");
        yield* manager.cancelDownload(ids[0]!);
        yield* Effect.sleep("150 millis");
        expect(spawned).toBe(3);

        yield* manager.resumeDownload(ids[3]!);
        yield* Effect.sleep("150 millis");
        expect(spawned).toBe(4);

        yield* Fiber.join(collector);
        for (const id of ids.slice(1)) {
          yield* manager.cancelDownload(id);
        }
        yield* Effect.sleep("50 millis");
        return events;
      }).pipe(Effect.provide(layer)),
    );

    const queuedId = collected.find((e) => e._tag === "DownloadPaused")?.id;
    expect(queuedId).toBeDefined();
    expect(collected.some((e) => e._tag === "DownloadPaused" && e.id === queuedId)).toBe(true);
    expect(collected.some((e) => e._tag === "DownloadResumed" && e.id === queuedId)).toBe(true);
    expect(collected.some((e) => e._tag === "DownloadStart" && e.id === queuedId)).toBe(true);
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
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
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

  test("DownloadManager emits final 100% progress, stages, ignores cleanup lines, and preserves carousel first path", async () => {
    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(55),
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
              [
                "before_dl:Slide 1|https://cdn.example/1.jpg|12|1000",
                "progress:900|1000|500000|1",
                "progress:1000|1000|500000|0",
                "[Merger] Merging formats into /tmp/out.mp4",
                "Deleting original file /tmp/out.f137.mp4 (pass -k to keep)",
                "after_move:/tmp/out-1.mp4",
                "before_dl:Slide 2|https://cdn.example/2.jpg|12|1000",
                "after_move:/tmp/out-2.mp4",
              ].join("\n") + "\n",
            ),
          ),
          stderr: Stream.empty,
          all: Stream.empty,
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

        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

        const collector = yield* bus.subscribe.pipe(
          Stream.take(6),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        yield* manager.startDownload("instagram.com/reels/C12345/");
        yield* Fiber.join(collector);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(events.map((e) => e._tag)).toEqual([
      "DownloadInit",
      "DownloadStart",
      "DownloadProgress",
      "DownloadProgress",
      "DownloadStage",
      "DownloadComplete",
    ]);
    expect(events[0]?._tag === "DownloadInit" ? events[0].url : "").toBe(
      "https://instagram.com/reels/C12345/",
    );
    expect(events[3]?._tag === "DownloadProgress" ? events[3].downloadedBytes : 0).toBe(1000);
    expect(events[4]?._tag === "DownloadStage" ? events[4].stage : "").toBe("Merging streams");
    expect(events[5]?._tag === "DownloadComplete" ? events[5].filePath : "").toBe("/tmp/out-1.mp4");
  });

  test("DownloadManager surfaces BinaryNotFoundError details instead of generic failure", async () => {
    const spawnerLayer = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
      ChildProcessSpawner.make(() => Effect.die("Should not spawn")),
    );
    const missingBinLayer = Layer.succeed(BinaryResolver)(
      BinaryResolver.of({
        paths: Effect.fail(
          new BinaryNotFoundError({
            binary: "yt-dlp",
            searchedPaths: ["/tmp/bin/yt-dlp"],
          }),
        ),
        resolveBinary: () =>
          Effect.fail(
            new BinaryNotFoundError({
              binary: "yt-dlp",
              searchedPaths: ["/tmp/bin/yt-dlp"],
            }),
          ),
      }),
    );
    const binarySetupLayer = Layer.succeed(BinarySetup)(
      BinarySetup.of({
        getStatus: Effect.succeed({ ffmpeg: true, ytDlp: true }),
        getFfmpegVersion: Effect.succeed("7.1"),
        setupFfmpeg: () => Effect.void,
        setupYtDlp: Effect.void,
        useExistingFfmpeg: () =>
          Effect.succeed({ ffmpeg: true, ytDlp: true, ffmpegSource: "custom" }),
        cleanupLegacyFfmpeg: Effect.void,
        removeDownloadedBinaries: Effect.succeed({
          ffmpeg: false,
          ytDlp: false,
          managedBinariesSizeBytes: 0,
        }),
        subscribeProgress: Stream.empty,
      }),
    );
    const layer = makeCoreAppLayer({
      checkOnline: () => Effect.succeed(true),
      dbPath: ":memory:",
      spawnerLayer,
      binaryResolverLayer: missingBinLayer,
      binarySetupLayer,
      desktopBridgeLayer: Layer.succeed(DesktopBridge)(
        DesktopBridge.of({
          selectFolder: Effect.succeed(null),
          selectFile: () => Effect.succeed(null),
          pickFfmpegInstallDir: () => Effect.succeed(null),
          pickExistingFfmpeg: () => Effect.succeed(null),
          showItemInFolder: () => Effect.void,
          openExternalUrl: () => Effect.void,
          applyUpdate: Effect.void,
          getLocalVersion: Effect.succeed("0.3.0-test"),
          getLocalChannel: Effect.succeed("dev"),
          startAutoUpdater: () => Effect.void,
        }),
      ),
      systemEncodersLayer: Layer.succeed(SystemEncoders)(
        SystemEncoders.of({ detectSupportedEncoders: Effect.succeed([FFmpegEncoderEnum.CPU]) }),
      ),
    });

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];

        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

        const collector = yield* bus.subscribe.pipe(
          Stream.take(1),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Fiber.join(collector);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(events[0]?._tag).toBe("DownloadError");
    expect(events[0]?._tag === "DownloadError" ? events[0].msg : "").toContain("Missing yt-dlp");
  });

  test("YtDlpService refuses to update while downloads are active", async () => {
    const started = Deferred.makeUnsafe<void>();
    const gate = Deferred.makeUnsafe<void>();

    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(888),
          exitCode: Deferred.await(gate).pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
          exitStatus: Deferred.await(gate).pipe(
            Effect.as({ _tag: "Exited" as const, code: ChildProcessSpawner.ExitCode(0) }),
          ),
          isRunning: Effect.succeed(true),
          kill: () => Effect.sync(() => Deferred.doneUnsafe(gate, Effect.succeed(void 0))),
          stdin: Sink.drain,
          stdout: Stream.fromEffect(
            Effect.sync(() => {
              Deferred.doneUnsafe(started, Effect.succeed(void 0));
              return encode("before_dl:Active|NA|NA|NA\n");
            }),
          ).pipe(Stream.concat(Stream.never)),
          stderr: Stream.empty,
          all: Stream.never,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      ),
    );

    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const ytdlp = yield* YtDlpService;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

        const id = yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Deferred.await(started);
        const result = yield* Effect.exit(ytdlp.update);
        yield* manager.cancelDownload(id);
        return result;
      }).pipe(Effect.provide(layer)),
    );

    expect(exit._tag).toBe("Failure");
  });

  test("YtDlpService falls back to BinarySetup when yt-dlp refuses self-update", async () => {
    let installedManaged = false;
    const spawnerLayer = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
      ChildProcessSpawner.make((command) => {
        const args = command._tag === "StandardCommand" ? command.args : [];
        const isUpdate = args.includes("--update");
        if (isUpdate) {
          return Effect.succeed(
            ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(401),
              exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
              exitStatus: Effect.succeed({
                _tag: "Exited",
                code: ChildProcessSpawner.ExitCode(1),
              }),
              isRunning: Effect.succeed(false),
              kill: () => Effect.void,
              stdin: Sink.drain,
              stdout: Stream.empty,
              stderr: Stream.make(
                encode(
                  "ERROR: yt-dlp's self-update mechanism is disabled on your system. Installed with apt.",
                ),
              ),
              all: Stream.empty,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
              unref: Effect.succeed(Effect.void),
            }),
          );
        }
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(402),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
            exitStatus: Effect.succeed({
              _tag: "Exited",
              code: ChildProcessSpawner.ExitCode(0),
            }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            stdin: Sink.drain,
            stdout: Stream.make(encode("2026.06.01\n")),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          }),
        );
      }),
    );

    const binarySetupLayer = Layer.succeed(BinarySetup)(
      BinarySetup.of({
        getStatus: Effect.succeed({ ffmpeg: true, ytDlp: true }),
        getFfmpegVersion: Effect.succeed("7.1"),
        setupFfmpeg: () => Effect.void,
        setupYtDlp: Effect.sync(() => {
          installedManaged = true;
        }),
        useExistingFfmpeg: () =>
          Effect.succeed({ ffmpeg: true, ytDlp: true, ffmpegSource: "custom" }),
        cleanupLegacyFfmpeg: Effect.void,
        removeDownloadedBinaries: Effect.succeed({
          ffmpeg: false,
          ytDlp: false,
          managedBinariesSizeBytes: 0,
        }),
        subscribeProgress: Stream.empty,
      }),
    );

    const layer = makeCoreAppLayer({
      checkOnline: () => Effect.succeed(true),
      dbPath: ":memory:",
      spawnerLayer,
      binaryResolverLayer: Layer.succeed(BinaryResolver)(
        BinaryResolver.of({
          paths: Effect.succeed({
            ytDlp: "/mock/yt-dlp",
            ffmpeg: "/mock/ffmpeg",
            ffprobe: "/mock/ffprobe",
          }),
          resolveBinary: (name) => Effect.succeed(`/mock/${name}`),
        }),
      ),
      binarySetupLayer,
      desktopBridgeLayer: Layer.succeed(DesktopBridge)(
        DesktopBridge.of({
          selectFolder: Effect.succeed(null),
          selectFile: () => Effect.succeed(null),
          pickFfmpegInstallDir: () => Effect.succeed(null),
          pickExistingFfmpeg: () => Effect.succeed(null),
          showItemInFolder: () => Effect.void,
          openExternalUrl: () => Effect.void,
          applyUpdate: Effect.void,
          getLocalVersion: Effect.succeed("0.3.0-test"),
          getLocalChannel: Effect.succeed("dev"),
          startAutoUpdater: () => Effect.void,
        }),
      ),
      systemEncodersLayer: Layer.succeed(SystemEncoders)(
        SystemEncoders.of({ detectSupportedEncoders: Effect.succeed([FFmpegEncoderEnum.CPU]) }),
      ),
    });

    const result = await Effect.runPromise(
      YtDlpService.use((ytdlp) => ytdlp.update).pipe(Effect.provide(layer)),
    );

    expect(installedManaged).toBe(true);
    expect(result).toEqual({ alreadyLatest: false, version: "2026.06.01" });
  });

  if (process.platform !== "win32") {
    test("DownloadManager pauses, resumes, and cancels real child processes", async () => {
      const binDir = mkdtempSync(join(tmpdir(), "grabbr-pause-bin-"));
      const outDir = mkdtempSync(join(tmpdir(), "grabbr-pause-out-"));
      tempDirs.push(binDir, outDir);

      const fakeYtDlp = join(binDir, "yt-dlp");
      writeFileSync(
        fakeYtDlp,
        [
          "#!/bin/sh",
          "echo 'before_dl:Pause Test|NA|NA|NA'",
          "while true; do sleep 1; done",
          "",
        ].join("\n"),
      );
      const fakeFfmpeg = join(binDir, "ffmpeg");
      writeFileSync(fakeFfmpeg, "#!/bin/sh\nexit 0\n");
      const fakeFfprobe = join(binDir, "ffprobe");
      writeFileSync(fakeFfprobe, "#!/bin/sh\nexit 0\n");
      const { chmodSync } = await import("node:fs");
      chmodSync(fakeYtDlp, 0o755);
      chmodSync(fakeFfmpeg, 0o755);
      chmodSync(fakeFfprobe, 0o755);

      const binarySetupLayer = Layer.succeed(BinarySetup)(
        BinarySetup.of({
          getStatus: Effect.succeed({ ffmpeg: true, ytDlp: true }),
          getFfmpegVersion: Effect.succeed("7.1"),
          setupFfmpeg: () => Effect.void,
          setupYtDlp: Effect.void,
          useExistingFfmpeg: () =>
            Effect.succeed({ ffmpeg: true, ytDlp: true, ffmpegSource: "custom" }),
          cleanupLegacyFfmpeg: Effect.void,
          removeDownloadedBinaries: Effect.succeed({
            ffmpeg: false,
            ytDlp: false,
            managedBinariesSizeBytes: 0,
          }),
          subscribeProgress: Stream.empty,
        }),
      );
      const layer = makeCoreAppLayer({
        checkOnline: () => Effect.succeed(true),
        dbPath: ":memory:",
        spawnerLayer: NodeChildProcessSpawnerLayer,
        binaryResolverLayer: Layer.succeed(BinaryResolver)(
          BinaryResolver.of({
            paths: Effect.succeed({ ytDlp: fakeYtDlp, ffmpeg: fakeFfmpeg, ffprobe: fakeFfprobe }),
            resolveBinary: (name) => Effect.succeed(join(binDir, name)),
          }),
        ),
        binarySetupLayer,
        desktopBridgeLayer: Layer.succeed(DesktopBridge)(
          DesktopBridge.of({
            selectFolder: Effect.succeed(null),
            selectFile: () => Effect.succeed(null),
            pickFfmpegInstallDir: () => Effect.succeed(null),
            pickExistingFfmpeg: () => Effect.succeed(null),
            showItemInFolder: () => Effect.void,
            openExternalUrl: () => Effect.void,
            applyUpdate: Effect.void,
            getLocalVersion: Effect.succeed("0.3.0-test"),
            getLocalChannel: Effect.succeed("dev"),
            startAutoUpdater: () => Effect.void,
          }),
        ),
        systemEncodersLayer: Layer.succeed(SystemEncoders)(
          SystemEncoders.of({ detectSupportedEncoders: Effect.succeed([FFmpegEncoderEnum.CPU]) }),
        ),
      });

      const events = await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const bus = yield* DownloadEvents;
          const prefs = yield* PreferencesRepository;
          yield* prefs.set("base.filesystem.output", outDir);
          const collected: DownloadEvent[] = [];

          const collector = yield* bus.subscribe.pipe(
            Stream.take(5),
            Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
            Effect.forkChild,
          );

          yield* Effect.yieldNow;
          const id = yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
          while (!collected.some((e) => e._tag === "DownloadStart")) {
            yield* Effect.sleep("10 millis");
          }
          yield* manager.pauseDownload(id);
          yield* Effect.sleep("20 millis");
          yield* manager.resumeDownload(id);
          yield* Effect.sleep("20 millis");
          yield* manager.cancelDownload(id);
          yield* Fiber.join(collector);
          return collected;
        }).pipe(Effect.provide(layer)),
      );

      expect(events.map((e) => e._tag)).toEqual([
        "DownloadInit",
        "DownloadStart",
        "DownloadPaused",
        "DownloadResumed",
        "DownloadCancel",
      ]);
    });
  }

  test("friendlyDownloadError maps common yt-dlp failures", () => {
    expect(friendlyDownloadError("ERROR: Video unavailable")).toContain("unavailable");
    expect(friendlyDownloadError("ERROR: Private video")).toBe("This video is private.");
    expect(friendlyDownloadError("ERROR: Please sign in")).toContain("cookies.txt");
    expect(friendlyDownloadError("ERROR: HTTP Error 403: Forbidden")).toContain("403");
    expect(friendlyDownloadError("ERROR: HTTP Error 429: Too Many Requests")).toContain(
      "Too many requests",
    );
    expect(friendlyDownloadError("ERROR: Unsupported URL")).toContain("isn't supported");
    expect(friendlyDownloadError("ERROR: urlopen error timed out")).toContain("No internet");
    expect(friendlyDownloadError("ERROR: something bespoke happened")).toBe(
      "ERROR: something bespoke happened",
    );
    expect(friendlyDownloadError("")).toBe("Something went wrong");
  });

  test("DownloadManager refuses to start downloads while offline", async () => {
    let spawned = 0;
    const layer = makeTestDeps(
      () =>
        Effect.sync(() => {
          spawned++;
          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
            exitStatus: Effect.succeed({
              _tag: "Exited" as const,
              code: ChildProcessSpawner.ExitCode(0),
            }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          });
        }),
      { checkOnline: () => Effect.succeed(false) },
    );

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        const collector = yield* bus.subscribe.pipe(
          Stream.take(1),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Fiber.join(collector);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(spawned).toBe(0);
    expect(events[0]?._tag).toBe("DownloadError");
    expect(events[0]?._tag === "DownloadError" ? events[0].name : "").toBe("Source unavailable");
  });

  test("DownloadManager probes the source site for Instagram downloads", async () => {
    let probedUrl = "";
    const layer = makeTestDeps(
      () => Effect.die("download should stop before spawning without an output directory"),
      {
        checkOnline: (url) =>
          Effect.sync(() => {
            probedUrl = url;
            return true;
          }),
      },
    );

    await Effect.runPromise(
      DownloadManager.use((manager) =>
        manager.startDownload("https://www.instagram.com/reel/C12345/"),
      ).pipe(Effect.provide(layer)),
    );

    expect(probedUrl).toBe("https://www.instagram.com/");
  });

  test("DownloadManager keeps raw stderr in Custom Args mode", async () => {
    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(78),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
          exitStatus: Effect.succeed({
            _tag: "Exited" as const,
            code: ChildProcessSpawner.ExitCode(1),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(encode("before_dl:Broken Video|NA|NA|NA\n")),
          stderr: Stream.make(encode("ERROR: Video unavailable\n")),
          all: Stream.empty,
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
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        yield* prefs.set("base.general.customArgs", "--format bv+ba/best");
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

    expect(events[2]?._tag === "DownloadError" ? events[2].msg : "").toBe(
      "ERROR: Video unavailable",
    );
  });

  test("DownloadManager aggregates progress across audio and video streams", async () => {
    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(79),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited" as const,
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(
            encode(
              [
                "before_dl:Agg Test|NA|NA|NA",
                "progress:50|100|1000|1",
                "progress:100|100|1000|0",
                "progress:25|50|2000|1",
                "progress:50|50|2000|0",
                "",
              ].join("\n"),
            ),
          ),
          stderr: Stream.empty,
          all: Stream.empty,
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
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        const collector = yield* bus.subscribe.pipe(
          Stream.take(7),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Fiber.join(collector);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    const progress = events
      .filter((e) => e._tag === "DownloadProgress")
      .map((e) => [
        e._tag === "DownloadProgress" ? e.downloadedBytes : 0,
        e._tag === "DownloadProgress" ? e.totalBytesEstimate : undefined,
      ]);
    expect(progress).toEqual([
      [50, 100],
      [100, 100],
      [125, 150],
      [150, 150],
    ]);
  });

  test("DownloadManager pauses via interrupt and resumes by respawning (Windows strategy)", async () => {
    let spawned = 0;
    const gates: Array<Deferred.Deferred<void>> = [];
    const layer = makeTestDeps(
      () =>
        Effect.sync(() => {
          spawned++;
          const gate = Deferred.makeUnsafe<void>();
          gates.push(gate);
          return ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(3000 + spawned),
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
            stdout: Stream.make(encode("before_dl:Win Pause|NA|NA|NA\n")),
            stderr: Stream.empty,
            all: Stream.never,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          });
        }),
      { pauseViaInterrupt: true },
    );

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        const collector = yield* bus.subscribe.pipe(
          Stream.take(7),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        const id = yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        while (!collected.some((e) => e._tag === "DownloadStart")) {
          yield* Effect.sleep("10 millis");
        }
        expect(spawned).toBe(1);

        yield* manager.pauseDownload(id);
        yield* Effect.sleep("100 millis");
        expect(spawned).toBe(1);

        yield* manager.resumeDownload(id);
        while (spawned < 2) {
          yield* Effect.sleep("10 millis");
        }
        Deferred.doneUnsafe(gates[1]!, Effect.succeed(void 0));
        yield* Fiber.join(collector);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(events.some((e) => e._tag === "DownloadPaused")).toBe(true);
    expect(events.some((e) => e._tag === "DownloadResumed")).toBe(true);
    expect(events.some((e) => e._tag === "DownloadCancel")).toBe(false);
    expect(events.some((e) => e._tag === "DownloadComplete")).toBe(true);
    expect(spawned).toBe(2);
  });

  test("DownloadManager skips folder and cookies checks when customArgs supplies output flags", async () => {
    let seenArgs: string[] = [];
    const layer = makeTestDeps((command) => {
      const cmd = command as unknown as { args?: string[] };
      seenArgs = cmd.args ?? [];
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(900),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited" as const,
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.fromIterable([
            encode("before_dl:Custom Out|NA|NA|NA\n"),
            encode("after_move:/out/a.mp4\n"),
          ]),
          stderr: Stream.empty,
          all: Stream.never,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        const collected: DownloadEvent[] = [];

        yield* prefs.set("base.filesystem.output", "");
        yield* prefs.set("base.filesystem.cookies", "/nonexistent/cookies.txt");
        yield* prefs.set("base.general.customArgs", "-o /out/%(title)s.%(ext)s -f best");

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

    expect(events.map((e) => e._tag)).toEqual([
      "DownloadInit",
      "DownloadStart",
      "DownloadComplete",
    ]);
    expect(seenArgs).not.toContain("--cookies");
    expect(seenArgs).not.toContain("--paths");
    expect(seenArgs.slice(-5)).toEqual([
      "-o",
      "/out/%(title)s.%(ext)s",
      "-f",
      "best",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    ]);
  });

  test("YtDlpService.checkAndAutoUpdate skips when up-to-date and updates when newer", async () => {
    let localVersion = "2026.06.01";
    let updateCalls = 0;

    const layer = makeTestDeps((command) => {
      const cmd = command as unknown as { command: string; args: readonly string[] };
      const isUpdate = cmd.args.includes("--update");
      if (isUpdate) {
        updateCalls += 1;
        localVersion = "2026.07.01";
      }
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(4001),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited" as const,
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(encode(isUpdate ? "Updated yt-dlp\n" : `${localVersion}\n`)),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    const upToDate = await Effect.runPromise(
      YtDlpService.use((svc) =>
        svc.checkAndAutoUpdate({ fetchLatestTag: () => Effect.succeed("2026.06.01") }),
      ).pipe(Effect.provide(layer)),
    );
    expect(upToDate).toEqual({ status: "up-to-date", version: "2026.06.01" });
    expect(updateCalls).toBe(0);

    const updated = await Effect.runPromise(
      YtDlpService.use((svc) =>
        svc.checkAndAutoUpdate({ fetchLatestTag: () => Effect.succeed("2026.07.01") }),
      ).pipe(Effect.provide(layer)),
    );
    expect(updated).toEqual({ status: "updated", version: "2026.07.01" });
    expect(updateCalls).toBe(1);
  });

  test("YtDlpService.checkAndAutoUpdate silently skips on fetch failure or active downloads", async () => {
    const layer = makeTestDeps((command) => {
      const cmd = command as unknown as { command: string; args: readonly string[] };
      const isVersion = cmd.args.includes("--version");
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(4002),
          exitCode: isVersion
            ? Effect.succeed(ChildProcessSpawner.ExitCode(0))
            : Effect.never.pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
          exitStatus: isVersion
            ? Effect.succeed({ _tag: "Exited" as const, code: ChildProcessSpawner.ExitCode(0) })
            : Effect.never,
          isRunning: Effect.succeed(!isVersion),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: isVersion ? Stream.make(encode("2026.06.01\n")) : Stream.never,
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    const results = await Effect.runPromise(
      Effect.gen(function* () {
        const ytdlp = yield* YtDlpService;
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const fetchFailed = yield* ytdlp.checkAndAutoUpdate({
          fetchLatestTag: () => Effect.succeed(null),
        });
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        const id = yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Effect.yieldNow;
        const skippedActive = yield* ytdlp.checkAndAutoUpdate({
          fetchLatestTag: () => Effect.succeed("2026.09.01"),
        });
        yield* manager.cancelDownload(id);
        return { fetchFailed, skippedActive };
      }).pipe(Effect.provide(layer)),
    );

    expect(results.fetchFailed).toEqual({ status: "skipped-error" });
    expect(results.skippedActive).toEqual({ status: "skipped-active" });
  });

  test("emits DownloadExists when yt-dlp skips an existing final file and overwrites when requested", async () => {
    const capturedArgs: string[][] = [];
    const layer = makeTestDeps((cmd) => {
      if (cmd._tag !== "StandardCommand") {
        throw new Error("Expected StandardCommand");
      }
      const args = cmd.args.map((arg) => (typeof arg === "string" ? arg : String(arg)));
      capturedArgs.push(args);
      const isOverwrite = args.includes("--force-overwrites");
      const lines = isOverwrite
        ? [
            "before_dl:Existing Video|NA|12|1000",
            "[download] Destination: /tmp/downloads/Existing_Video.mp4",
            "progress:1000|1000|500|0",
            "after_move:/tmp/downloads/Existing_Video.mp4",
          ]
        : [
            "before_dl:Existing Video|NA|12|1000",
            "[download] /tmp/downloads/Existing_Video.mp4 has already been downloaded",
            "progress:NA|1000|NA|NA",
            "after_move:/tmp/downloads/Existing_Video.mp4",
          ];
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(4003),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited" as const,
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(encode(`${lines.join("\n")}\n`)),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const downloadEvents = yield* DownloadEvents;
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

        const collected: DownloadEvent[] = [];
        const watcher = yield* downloadEvents.subscribe.pipe(
          Stream.tap((e) => Effect.sync(() => collected.push(e))),
          Stream.takeWhile((e) => e._tag !== "DownloadComplete"),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;

        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Effect.sleep("20 millis");
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
          overwrite: true,
        });
        yield* Fiber.join(watcher);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    const existsEvent = events.find((e) => e._tag === "DownloadExists");
    expect(existsEvent).toBeDefined();
    expect(existsEvent?._tag === "DownloadExists" ? existsEvent.filePath : "").toBe(
      "/tmp/downloads/Existing_Video.mp4",
    );
    expect(capturedArgs[0]).not.toContain("--force-overwrites");
    expect(capturedArgs[1]).toContain("--force-overwrites");
  });

  test("emits DownloadComplete when only an intermediate stream was already downloaded", async () => {
    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(4004),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({
            _tag: "Exited" as const,
            code: ChildProcessSpawner.ExitCode(0),
          }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(
            encode(
              [
                "before_dl:Merged Video|NA|12|2000",
                "[download] /tmp/downloads/Merged_Video.f137.mp4 has already been downloaded",
                "[download] Destination: /tmp/downloads/Merged_Video.f251.webm",
                "progress:500|500|500|0",
                '[Merger] Merging formats into "/tmp/downloads/Merged_Video.mp4"',
                "after_move:/tmp/downloads/Merged_Video.mp4",
              ].join("\n") + "\n",
            ),
          ),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      ),
    );

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const downloadEvents = yield* DownloadEvents;
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

        const collected: DownloadEvent[] = [];
        const watcher = yield* downloadEvents.subscribe.pipe(
          Stream.tap((e) => Effect.sync(() => collected.push(e))),
          Stream.takeUntil((e) => e._tag === "DownloadComplete"),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Fiber.join(watcher);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(events.some((e) => e._tag === "DownloadExists")).toBe(false);
    expect(events.some((e) => e._tag === "DownloadComplete")).toBe(true);
  });

  test("parseFfmpegProgressBlock parses live percent, fps, speed, and ETA from the latest block", () => {
    const sample = [
      "frame=24",
      "fps=12.00",
      "out_time_us=1000000",
      "speed=0.5x",
      "progress=continue",
      "frame=120",
      "fps=30.40",
      "out_time_us=5000000",
      "speed=1.25x",
      "progress=continue",
    ].join("\n");

    const parsed = parseFfmpegProgressBlock(sample, 10);
    expect(parsed).toEqual({
      percent: 50,
      fps: 30.4,
      speed: 1.25,
      etaSeconds: 4,
      ended: false,
    });
  });
});
