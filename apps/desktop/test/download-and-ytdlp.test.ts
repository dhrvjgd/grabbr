import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { MediaTypeEnum } from "@grabbr/shared/preferences";
import { Deferred, Effect, Fiber, Layer, Queue, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { BinaryNotFoundError } from "../src/main/errors.ts";
import { resolveStagingDir, resolveStagingRoot } from "../src/main/lib/download-staging.ts";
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

type TestSpawn = ChildProcessSpawner.ChildProcessSpawner["Service"]["spawn"];

const makeTestDeps = (
  spawnHandler: TestSpawn,
  options?: {
    readonly checkOnline?: (probeUrl: string) => Effect.Effect<boolean>;
    readonly pauseViaInterrupt?: boolean;
    readonly stagingRegistryPath?: string;
    readonly downloadArchivePath?: string;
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
    stagingRegistryPath: options?.stagingRegistryPath,
    downloadArchivePath: options?.downloadArchivePath,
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

  test.each([
    {
      limit: 1,
      code: 101,
      out: 'after_move:"/saved/item.mp3"\n[info] Maximum number of downloads reached, stopping due to --max-downloads',
      error: "",
      expected: "DownloadComplete",
    },
    {
      limit: 0,
      code: 101,
      out: "[download] 1: Sample has already been recorded in the archive\n[info] Encountered a video that is already in the archive, stopping due to --break-on-existing",
      error: "",
      expected: "DownloadComplete",
    },
    {
      limit: 0,
      code: 0,
      out: "[download] 1: Sample has already been recorded in the archive",
      error: "",
      expected: "DownloadComplete",
    },
    {
      limit: 1,
      code: 101,
      out: "[info] Maximum number of downloads reached, stopping due to --max-downloads",
      error: "ERROR: Another item failed",
      expected: "DownloadError",
    },
    { limit: 1, code: 101, out: "", error: "", expected: "DownloadError" },
  ])("playlist stop $code $out $error", async ({ limit, code, out, error, expected }) => {
    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(500),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
          exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(encode(out + "\n")),
          stderr: Stream.make(encode(error + "\n")),
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      ),
    );
    const event = await Effect.runPromise(
      Effect.gen(function* () {
        const events = yield* DownloadEvents;
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        yield* prefs.set("base.videoSelection.useDownloadArchive", true);
        if (limit) yield* prefs.set("base.videoSelection.maxDownloads", limit);
        else yield* prefs.set("base.videoSelection.breakOnExisting", true);
        const watcher = yield* events.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadComplete" || e._tag === "DownloadError"),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/playlist?list=sample");
        return yield* Fiber.join(watcher);
      }).pipe(Effect.provide(layer), Effect.timeout("2 seconds")),
    );
    if (event._tag !== "Some") throw new Error("No completion event");
    expect(event.value._tag).toBe(expected);
    if (expected === "DownloadComplete") {
      if (limit) expect(event.value).toMatchObject({ filePath: "/saved/item.mp3" });
      else
        expect(event.value).toMatchObject({
          name: "Skipped · Already in download archive",
          filePath: "",
        });
    }
  });

  test("archive reset removes only its file and reports deletion failures", async () => {
    const dir = mkdtempSync(join(tmpdir(), "grabbr-archive-"));
    tempDirs.push(dir);
    const downloadArchivePath = join(dir, "archive.txt");
    const layer = makeTestDeps(() => Effect.die("unexpected spawn"), { downloadArchivePath });
    writeFileSync(downloadArchivePath, "test 1");
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        yield* manager.resetDownloadArchive;
        expect(existsSync(downloadArchivePath)).toBe(false);
        yield* manager.resetDownloadArchive;
        mkdirSync(downloadArchivePath);
        const attempt = yield* manager.resetDownloadArchive.pipe(Effect.result);
        expect(attempt._tag).toBe("Failure");
        expect(existsSync(downloadArchivePath)).toBe(true);
      }).pipe(Effect.provide(layer)),
    );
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
        yield* manager.startDownload("not-a-url");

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

  test.each([
    [
      "Video unavailable",
      "This video is unavailable — it may have been deleted, made private, or blocked in your region.",
    ],
    [
      "Requested format is not available",
      "No stream matched your download settings. Open Download options to check the available formats.",
    ],
  ])(
    "DownloadManager preserves the error before client warnings on non-zero exit (%s)",
    async (message, expected) => {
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
            stderr: Stream.make(
              encode(
                `ERROR: ${message}\nWARNING: Some tv client formats skipped as they are DRM protected\n`,
              ),
            ),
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
      expect(events[2]?._tag === "DownloadError" ? events[2].msg : "").toBe(expected);
    },
  );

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
        const isUpdate = args.includes("--update-to");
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
    expect(friendlyDownloadError("ERROR: Requested format is not available", "exact")).toContain(
      "selected streams",
    );
    expect(friendlyDownloadError("ERROR: No video formats found")).toContain("playable");
    expect(friendlyDownloadError("ERROR: This video is DRM protected")).toContain("DRM-protected");
    expect(friendlyDownloadError("ERROR: urlopen error timed out")).toContain("No internet");
    expect(friendlyDownloadError("ERROR: something bespoke happened")).toBe(
      "ERROR: something bespoke happened",
    );
    expect(friendlyDownloadError("")).toBe("Something went wrong");
  });

  test.each([
    ["ERROR: Postprocessing: ffmpeg: No space left on device", "No space left"],
    ["ENOSPC: write failed", "No space left"],
    ["ERROR: Postprocessing: Permission denied", "Permission denied"],
    ["ffmpeg: The file is being used by another process", "in use"],
    ["ffmpeg: File name too long", "shorter path"],
    ["ERROR: ffmpeg exited with code 1", "Conversion failed"],
  ])("reports the specific failure for %s", (message, expected) => {
    expect(friendlyDownloadError(message)).toContain(expected);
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

  test.each([
    ["https://www.instagram.com/reel/C12345/", "https://www.instagram.com/"],
    ["https://youtu.be/abc", "https://www.youtube.com/generate_204"],
    ["https://youtube.example.org:8043/clip", "https://youtube.example.org:8043/"],
    ["https://192.168.1.7.example.org/clip", "https://192.168.1.7.example.org/"],
  ])("probes the right source for %s", async (input, expected) => {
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
      DownloadManager.use((manager) => manager.startDownload(input)).pipe(Effect.provide(layer)),
    );

    expect(probedUrl).toBe(expected);
  });

  test("concurrent starts share a connectivity check only within the same origin", async () => {
    const probes: string[] = [];
    const layer = makeTestDeps(() => Effect.die("unexpected download"), {
      checkOnline: (url) =>
        Effect.gen(function* () {
          probes.push(url);
          yield* Effect.yieldNow;
          return false;
        }),
    });
    await Effect.runPromise(
      DownloadManager.use((manager) =>
        Effect.all(
          [
            manager.startDownload("https://example.org/1"),
            manager.startDownload("https://example.org/2"),
            manager.startDownload("https://example.org:8443/3"),
          ],
          { concurrency: "unbounded" },
        ),
      ).pipe(Effect.provide(layer)),
    );
    expect(probes.sort()).toEqual(["https://example.org/", "https://example.org:8443/"]);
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

  test("yt-dlp honors channel switches even when the target release is older", async () => {
    const stable = "2026.06.01";
    const nightly = "2026.06.05.232701";
    let localVersion = stable;
    const updates: string[][] = [];
    const layer = makeTestDeps((command) => {
      const args = command._tag === "StandardCommand" ? command.args : [];
      const isVersion = args.includes("--version");
      if (!isVersion) {
        updates.push(args.map(String));
        localVersion = args[1] === "nightly" ? nightly : stable;
      }
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(4010),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(encode(isVersion ? localVersion : "Updated yt-dlp")),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* YtDlpService;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.general.updateChannel", "nightly");
        expect(yield* svc.update).toEqual({ alreadyLatest: false, version: nightly });
        expect(
          yield* svc.checkAndAutoUpdate({ fetchLatestTag: () => Effect.succeed(nightly) }),
        ).toEqual({ status: "up-to-date", version: nightly });
        yield* prefs.set("base.general.updateChannel", "stable");
        expect(
          yield* svc.checkAndAutoUpdate({ fetchLatestTag: () => Effect.succeed(stable) }),
        ).toEqual({ status: "updated", version: stable });
        expect(
          yield* svc.checkAndAutoUpdate({ fetchLatestTag: () => Effect.succeed("2026.05.30") }),
        ).toEqual({ status: "up-to-date", version: stable });
      }).pipe(Effect.provide(layer)),
    );
    expect(updates).toEqual([
      ["--update-to", "nightly"],
      ["--update-to", "stable"],
    ]);
  });

  test("YtDlpService.checkAndAutoUpdate skips when up-to-date and updates when newer", async () => {
    let localVersion = "2026.06.01";
    let updateCalls = 0;

    const layer = makeTestDeps((command) => {
      const cmd = command as unknown as { command: string; args: readonly string[] };
      const isUpdate = cmd.args.includes("--update-to");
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

  const makeProbeLayer = (
    commands: string[][],
    {
      checkOnline,
      beforeExit = Effect.void,
      beforeSpawn = Effect.void,
      failFirst = false,
      downloadOutput,
    }: {
      checkOnline?: (url: string) => Effect.Effect<boolean>;
      beforeExit?: Effect.Effect<void>;
      beforeSpawn?: Effect.Effect<void>;
      failFirst?: boolean;
      downloadOutput?: (args: string[]) => string;
    } = {},
  ) => {
    const spawn: TestSpawn = (command) => {
      if (command._tag !== "StandardCommand") throw new Error("Expected standard command");
      const args = command.args.map(String);
      commands.push(args);
      const client = args.find((arg) => arg.startsWith("youtube:player_client="));
      const missingFormats =
        (failFirst && commands.length === 1) || (client && !client.includes("default,"));
      const code = ChildProcessSpawner.ExitCode(missingFormats ? 1 : 0);
      const output = args.includes("--dump-single-json")
        ? JSON.stringify({
            title: "Sample",
            formats: [{ format_id: "18", vcodec: "avc1", acodec: "aac" }],
          })
        : (downloadOutput?.(args) ?? 'after_move:"/tmp/downloads/Sample.mp3"\n');
      return beforeSpawn.pipe(
        Effect.as(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(5100),
            exitCode: beforeExit.pipe(Effect.as(code)),
            exitStatus: Effect.succeed({ _tag: "Exited", code }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            stdin: Sink.drain,
            stdout: Stream.make(encode(output)),
            stderr: missingFormats
              ? Stream.make(encode("ERROR: [youtube] Requested format is not available"))
              : Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          }),
        ),
      );
    };
    return makeTestDeps(spawn, { checkOnline });
  };

  const collectProgress = (lines: string[]) => {
    const layer = makeProbeLayer([], {
      downloadOutput: () =>
        [
          "before_dl:Agg Test|NA|NA|NA",
          ...lines,
          'after_move:"/tmp/downloads/Sample.mp3"',
          "",
        ].join("\n"),
    });
    return Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        const collector = yield* bus.subscribe.pipe(
          Stream.takeUntil((e) => e._tag === "DownloadComplete" || e._tag === "DownloadError"),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://example.org/clip");
        const events = yield* Fiber.join(collector);
        expect(events.at(-1)?._tag).toBe("DownloadComplete");
        return events
          .filter((e) => e._tag === "DownloadProgress")
          .map((e) => [e.downloadedBytes, e.totalBytesEstimate]);
      }).pipe(Effect.provide(layer), Effect.timeout("3 seconds")),
    );
  };

  test("DownloadManager coalesces rapid progress but preserves stream boundaries and final totals", async () => {
    const progress = await collectProgress([
      "progress:500000|2000000|10000000|1|downloading",
      "progress:1000000|2000000|10000000|1|downloading",
      "progress:1500000|2000000|10000000|1|downloading",
      "progress:2000000|2000000|10000000|0|downloading",
      "progress:2000000|2000000|8000000|NA|finished",
      "progress:25|50|2000|1|downloading",
      "progress:50|50|2000|0|downloading",
      "progress:50|50|2200|NA|finished",
      // The next track can start with more bytes than the previous one ended with.
      "progress:60|NA|NA|NA|downloading",
      "progress:100|NA|NA|NA|finished",
    ]);
    expect(progress).toEqual([
      [500000, 2000000],
      [2000000, 2000000],
      [2000025, 2000050],
      [2000050, 2000050],
      [2000110, undefined],
      [2000150, 2000150],
    ]);
  });

  test("counts both tracks when an external downloader only reports finished events", async () => {
    const progress = await collectProgress([
      "progress:1266|1266|203299|NA|finished",
      "progress:2292|2292|489851|NA|finished",
    ]);
    expect(progress).toEqual([
      [1266, 1266],
      [3558, 3558],
    ]);
  });

  test("publishes a single update for a track downloaded in one chunk", async () => {
    const progress = await collectProgress([
      "progress:400|400|NA|0|downloading",
      "progress:400|400|9000|NA|finished",
    ]);
    expect(progress).toEqual([[400, 400]]);
  });

  test("discards an underestimated size until the track finishes", async () => {
    const progress = await collectProgress([
      "progress:1100|1000|50|4|downloading",
      "progress:1300|1000|NA|NA|finished",
    ]);
    expect(progress).toEqual([
      [1100, undefined],
      [1300, 1300],
    ]);
  });

  test("local media downloads can start when a HEAD request to the server root would fail", async () => {
    const commands: string[][] = [];
    const probes: string[] = [];
    const layer = makeProbeLayer(commands, {
      checkOnline: (url) =>
        Effect.sync(() => {
          probes.push(url);
          return false;
        }),
    });
    const hosts = ["localhost:3000", "127.0.0.1", "[::1]", "192.168.1.7", "[fd00::1]", "nas.local"];
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const bus = yield* DownloadEvents;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        for (const host of hosts) {
          const watcher = yield* bus.subscribe.pipe(
            Stream.filter((e) => e._tag === "DownloadComplete" || e._tag === "DownloadError"),
            Stream.runHead,
            Effect.forkChild,
          );
          yield* Effect.yieldNow;
          yield* manager.startDownload(`http://${host}/clip.mp4`);
          expect(yield* Fiber.join(watcher)).toMatchObject({ value: { _tag: "DownloadComplete" } });
        }
      }).pipe(Effect.provide(layer), Effect.timeout("2 seconds")),
    );
    expect(commands).toHaveLength(hosts.length);
    expect(probes).toEqual([]);
  });

  test.each(["video", "audio"] as const)(
    "detects a %s conflict from before_dl without waiting for a transfer",
    async (type) => {
      const out = mkdtempSync(join(tmpdir(), "grabbr-early-conflict-"));
      tempDirs.push(out);
      const target = join(out, type === "audio" ? "clip.mp3" : "clip.mp4");
      writeFileSync(target, "saved");
      const layer = makeProbeLayer([], {
        beforeExit: Effect.never,
        downloadOutput(args) {
          const home = args.find((arg) => arg.startsWith("home:"))!.slice(5);
          return (
            "before_dl:" +
            JSON.stringify({ filename: join(home, "clip.webm"), title: "Clip" }) +
            "\n"
          );
        },
      });
      await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const prefs = yield* PreferencesRepository;
          const bus = yield* DownloadEvents;
          yield* prefs.set("base.filesystem.output", out);
          const watcher = yield* bus.subscribe.pipe(
            Stream.filter((e) => e._tag === "DownloadExists" || e._tag === "DownloadError"),
            Stream.runHead,
            Effect.forkChild,
          );
          yield* Effect.yieldNow;
          yield* manager.startDownload("https://vimeo.com/123", { overrides: { type } });
          expect(yield* Fiber.join(watcher)).toMatchObject({
            value: { _tag: "DownloadExists", filePath: target },
          });
        }).pipe(Effect.provide(layer), Effect.timeout("1 second")),
      );
    },
  );

  test.each([" ", "relative.mp3"])(
    "an invalid replacement path %j cannot fall back to overwriting in the default folder",
    async (saveAsPath) => {
      const commands: string[][] = [];
      const event = await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const prefs = yield* PreferencesRepository;
          const bus = yield* DownloadEvents;
          yield* prefs.set("base.filesystem.output", "/tmp/downloads");
          const first = yield* bus.subscribe.pipe(Stream.runHead, Effect.forkChild);
          yield* Effect.yieldNow;
          yield* manager.startDownload("https://example.org/clip", { overwrite: true, saveAsPath });
          return yield* Fiber.join(first);
        }).pipe(Effect.provide(makeProbeLayer(commands)), Effect.timeout("2 seconds")),
      );
      expect(event).toMatchObject({
        value: { _tag: "DownloadError", name: "Invalid destination" },
      });
      expect(commands).toHaveLength(0);
    },
  );

  test.each(["changed", "unset"])(
    "Replace uses the confirmed file when the default folder has been %s",
    async (setting) => {
      const dir = mkdtempSync(join(tmpdir(), "grabbr-replace-"));
      tempDirs.push(dir);
      const target = join(dir, "100% Clip (2).mp3");
      writeFileSync(target, "previous");
      const commands: string[][] = [];
      const layer = makeProbeLayer(commands, {
        downloadOutput(args) {
          const home = args.find((arg) => arg.startsWith("home:"))!.slice(5);
          mkdirSync(home, { recursive: true });
          const path = join(home, "100% Clip (2).mp3");
          writeFileSync(path, "replacement");
          return "after_move:" + JSON.stringify({ path }) + "\n";
        },
      });
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const prefs = yield* PreferencesRepository;
          const bus = yield* DownloadEvents;
          if (setting === "changed") yield* prefs.set("base.filesystem.output", join(dir, "new"));
          const watcher = yield* bus.subscribe.pipe(
            Stream.filter(
              (e) =>
                e._tag === "DownloadComplete" ||
                e._tag === "DownloadError" ||
                e._tag === "DownloadExists",
            ),
            Stream.runHead,
            Effect.forkChild,
          );
          yield* Effect.yieldNow;
          yield* manager.startDownload("https://example.org/clip", {
            overwrite: true,
            saveAsPath: target,
          });
          return yield* Fiber.join(watcher);
        }).pipe(Effect.provide(layer), Effect.timeout("2 seconds")),
      );
      expect(result).toMatchObject({ value: { _tag: "DownloadComplete", filePath: target } });
      expect(await Bun.file(target).text()).toBe("replacement");
      expect(commands[0]![commands[0]!.indexOf("--output") + 1]).toBe("100%% Clip (2).%(ext)s");
    },
  );

  test("video metadata and a late collision cannot change an existing file", async () => {
    const out = mkdtempSync(join(tmpdir(), "grabbr-video-metadata-"));
    tempDirs.push(out);
    const target = join(out, "clip.mp4");
    const layer = makeProbeLayer([], {
      downloadOutput(args) {
        const home = args.find((arg) => arg.startsWith("home:"))!.slice(5);
        mkdirSync(home, { recursive: true });
        writeFileSync(target, "user file");
        const moved = join(home, "clip.mp4");
        writeFileSync(moved, "rewritten metadata");
        return "after_move:" + JSON.stringify({ path: moved }) + "\n";
      },
    });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const bus = yield* DownloadEvents;
        yield* prefs.set("base.filesystem.output", out);
        const watcher = yield* bus.subscribe.pipe(
          Stream.filter(
            (e) =>
              e._tag === "DownloadExists" ||
              e._tag === "DownloadComplete" ||
              e._tag === "DownloadError",
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://vimeo.com/123", { overrides: { type: "video" } });
        return yield* Fiber.join(watcher);
      }).pipe(Effect.provide(layer), Effect.timeout("2 seconds")),
    );
    expect(await Bun.file(target).text()).toBe("user file");
    expect(result).toMatchObject({ value: { _tag: "DownloadExists", filePath: target } });
  });

  test.each([false, true])(
    "audio conversion protects existing video, metadata and audio (custom temp: %s)",
    async (customTemp) => {
      const outDir = mkdtempSync(join(tmpdir(), "grabbr-audio-"));
      tempDirs.push(outDir);
      const video = join(outDir, "Playlist - Sample", "clip.mp4");
      const audio = join(outDir, "Playlist - Sample", "clip.mp3");
      const info = join(outDir, "Playlist - Sample", "clip.info.json");
      mkdirSync(join(outDir, "Playlist - Sample"));
      writeFileSync(video, "original video");
      const commands: string[][] = [];
      const layer = makeProbeLayer(commands, {
        downloadOutput: (args) => {
          const home = args.find((arg) => arg.startsWith("home:"))!.slice("home:".length);
          const folder = join(home, "Playlist - Sample");
          mkdirSync(folder, { recursive: true });
          // yt-dlp can consume and delete a same-named source in its output folder.
          rmSync(join(folder, "clip.mp4"), { force: true });
          const path = join(folder, "clip.mp3");
          writeFileSync(path, "audio " + commands.length);
          writeFileSync(join(folder, "clip.info.json"), "info " + commands.length);
          return "after_move:" + JSON.stringify({ path, playlistIndex: 3 }) + "\n";
        },
      });
      await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const prefs = yield* PreferencesRepository;
          const bus = yield* DownloadEvents;
          yield* prefs.set("base.filesystem.output", outDir);
          if (customTemp)
            yield* prefs.set("base.filesystem.paths", { temp: join(outDir, "custom") });
          for (const run of [1, 2, 3]) {
            const watcher = yield* bus.subscribe.pipe(
              Stream.filter(
                (e) =>
                  e._tag === "DownloadComplete" ||
                  e._tag === "DownloadExists" ||
                  e._tag === "DownloadError",
              ),
              Stream.runHead,
              Effect.forkChild,
            );
            yield* Effect.yieldNow;
            yield* manager.startDownload("https://vimeo.com/123", { overwrite: run === 3 });
            const event = yield* Fiber.join(watcher);
            expect(event).toMatchObject({
              value: {
                _tag: run === 2 ? "DownloadExists" : "DownloadComplete",
                filePath: audio,
                ...(run === 2 ? { playlistItem: 3 } : {}),
              },
            });
            expect(existsSync(video)).toBe(true);
            expect(yield* Effect.promise(() => Bun.file(audio).text())).toBe(
              run === 3 ? "audio 3" : "audio 1",
            );
            expect(yield* Effect.promise(() => Bun.file(info).text())).toBe("info 1");
          }
        }).pipe(Effect.provide(layer), Effect.timeout("3 seconds")),
      );
    },
  );

  test.each([true, false])(
    "an immediate cancel removes the job before it starts (pause first: %s)",
    async (pauseFirst) => {
      const commands: string[][] = [];
      await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const prefs = yield* PreferencesRepository;
          const bus = yield* DownloadEvents;
          yield* prefs.set("base.filesystem.output", "/tmp/downloads");
          const received: string[] = [];
          const watcher = yield* bus.subscribe.pipe(
            Stream.tap((e) => Effect.sync(() => received.push(e._tag))),
            Stream.runDrain,
            Effect.forkChild,
          );
          yield* Effect.yieldNow;
          const id = yield* manager.startDownload("https://vimeo.com/123");
          if (pauseFirst) yield* manager.pauseDownload(id);
          yield* manager.cancelDownload(id);
          yield* Effect.yieldNow;
          yield* Fiber.interrupt(watcher);
          expect(yield* manager.activeCount).toBe(0);
          expect(received).toEqual(
            pauseFirst ? ["DownloadPaused", "DownloadCancel"] : ["DownloadCancel"],
          );
          expect(commands).toHaveLength(0);
        }).pipe(Effect.provide(makeProbeLayer(commands)), Effect.timeout("2 seconds")),
      );
    },
  );

  test.each([true, false])(
    "cancel while a result is being delivered emits only one terminal event (failure: %s)",
    async (failFirst) => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const prefs = yield* PreferencesRepository;
          const bus = yield* DownloadEvents;
          yield* prefs.set("base.filesystem.output", "/tmp/downloads");
          const terminal: string[] = [];
          const attemptedCancel = Deferred.makeUnsafe<void>();
          const watcher = yield* bus.subscribe.pipe(
            Stream.runForEach((e) =>
              Effect.gen(function* () {
                if (e._tag === "DownloadCancel") terminal.push(e._tag);
                if (e._tag !== "DownloadComplete" && e._tag !== "DownloadError") return;
                terminal.push(e._tag);
                yield* manager.cancelDownload(e.id);
                yield* Deferred.succeed(attemptedCancel, undefined);
              }),
            ),
            Effect.forkChild,
          );
          yield* Effect.yieldNow;
          yield* manager.startDownload("https://vimeo.com/123");
          yield* Deferred.await(attemptedCancel);
          yield* Effect.yieldNow;
          yield* Fiber.interrupt(watcher);
          expect(terminal).toEqual([failFirst ? "DownloadError" : "DownloadComplete"]);
        }).pipe(Effect.provide(makeProbeLayer([], { failFirst })), Effect.timeout("2 seconds")),
      );
    },
  );

  test("a pause during process startup holds the job until resume", async () => {
    const commands: string[][] = [];
    const spawning = Deferred.makeUnsafe<void>();
    const release = Deferred.makeUnsafe<void>();
    const layer = makeProbeLayer(commands, {
      beforeSpawn: Deferred.succeed(spawning, undefined).pipe(
        Effect.andThen(Deferred.await(release)),
      ),
    });
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const bus = yield* DownloadEvents;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        const received: string[] = [];
        const watcher = yield* bus.subscribe.pipe(
          Stream.tap((e) => Effect.sync(() => received.push(e._tag))),
          Stream.takeUntil((e) => e._tag === "DownloadComplete"),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        const id = yield* manager.startDownload("https://vimeo.com/123");
        yield* Deferred.await(spawning);
        yield* manager.pauseDownload(id);
        yield* Deferred.succeed(release, undefined);
        yield* Effect.sleep("25 millis");
        expect(received).toContain("DownloadPaused");
        expect(received).not.toContain("DownloadComplete");
        yield* manager.resumeDownload(id);
        yield* Fiber.join(watcher);
        expect(received).toContain("DownloadResumed");
      }).pipe(Effect.provide(layer), Effect.timeout("2 seconds")),
    );
  });

  test("TV can preview and download even when it has no playable formats alone", async () => {
    const commands: string[][] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const bus = yield* DownloadEvents;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        yield* prefs.set("base.extractor.playerClient", "tv");
        const url = "https://youtu.be/abc";
        const preview = yield* manager.probeUrl!(url);
        expect(preview.formats?.[0]?.formatId).toBe("18");
        const terminal = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadComplete" || e._tag === "DownloadError"),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload(url);
        expect(yield* Fiber.join(terminal)).toMatchObject({ value: { _tag: "DownloadComplete" } });
      }).pipe(Effect.provide(makeProbeLayer(commands)), Effect.timeout("2 seconds")),
    );
    expect(commands).toHaveLength(2);
    for (const args of commands) expect(args).toContain("youtube:player_client=default,tv");
  });

  test("a failed preview retries immediately without blaming the download preset", async () => {
    const commands: string[][] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const preview = manager.probeUrl!("https://youtu.be/abc");
        const failed = yield* preview.pipe(Effect.result);
        expect(failed._tag).toBe("Failure");
        const retry = yield* preview;
        expect(retry.formats?.[0]?.formatId).toBe("18");
        yield* preview;
        expect(commands).toHaveLength(2);
        if (failed._tag === "Failure") {
          expect(failed.failure.message).not.toContain("Best preset");
          expect(failed.failure.message).toContain("playable");
        }
      }).pipe(Effect.provide(makeProbeLayer(commands, { failFirst: true }))),
    );
  });

  test("preview and download both ignore disabled cookies and report missing enabled cookies", async () => {
    const commands: string[][] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const bus = yield* DownloadEvents;
        const url = "https://youtu.be/abc";
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        yield* prefs.set("base.filesystem.cookies", "/nonexistent/cookies.txt");
        expect((yield* manager.probeUrl!(url).pipe(Effect.result))._tag).toBe("Failure");
        expect(commands).toHaveLength(0);
        yield* prefs.set("base.filesystem.noCookies", true);
        yield* prefs.set("base.filesystem.cookiesFromBrowser", "firefox");
        yield* prefs.set("base.filesystem.noCookiesFromBrowser", true);
        yield* manager.probeUrl!(url);
        const terminal = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadComplete" || e._tag === "DownloadError"),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload(url);
        expect(yield* Fiber.join(terminal)).toMatchObject({ value: { _tag: "DownloadComplete" } });
        for (const args of commands) {
          expect(args).not.toContain("--cookies");
          expect(args).not.toContain("--cookies-from-browser");
          expect(args).not.toContain("/nonexistent/cookies.txt");
        }
      }).pipe(Effect.provide(makeProbeLayer(commands)), Effect.timeout("2 seconds")),
    );
  });

  test("preview cache reuses equivalent requests and separates clients, playlist pages and network settings", async () => {
    const commands: string[][] = [];
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefs = yield* PreferencesRepository;
        const youtube = "https://www.youtube.com/watch?v=abc";
        const vimeo = "https://vimeo.com/123";
        yield* manager.probeUrl!(youtube);
        yield* manager.probeUrl!(vimeo);
        yield* prefs.set("base.extractor.playerClient", "android");
        yield* manager.probeUrl!(vimeo);
        expect(commands).toHaveLength(2);
        yield* manager.probeUrl!(youtube);
        expect(commands).toHaveLength(3);
        yield* prefs.set("base.extractor.playerClient", "default");
        yield* prefs.set("type", "video");
        yield* prefs.set("base.network", { forceIpv4: false });
        yield* manager.probeUrl!(youtube);
        expect(commands).toHaveLength(3);
        yield* prefs.set("base.network", { forceIpv4: true });
        yield* manager.probeUrl!(youtube);
        expect(commands).toHaveLength(4);
        const list = "https://www.youtube.com/playlist?list=items";
        yield* manager.probeUrl!(list);
        yield* manager.probeUrl!(list, { playlistStart: 51 });
        yield* manager.probeUrl!(list, { playlistStart: 1, playlistEnd: 50 });
        expect(commands).toHaveLength(6);
        expect(yield* manager.beginBinaryUpdate("yt-dlp")).toBe("started");
        expect((yield* manager.probeUrl!(youtube).pipe(Effect.result))._tag).toBe("Failure");
        yield* manager.endBinaryUpdate;
        yield* manager.probeUrl!(youtube);
        expect(commands).toHaveLength(7);
      }).pipe(Effect.provide(makeProbeLayer(commands))),
    );
  });

  test("concurrent previews share one extraction and block tool changes until it exits", async () => {
    const commands: string[][] = [];
    const release = Deferred.makeUnsafe<void>();
    const started = Deferred.makeUnsafe<void>();
    const wait = Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(release)));
    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const probe = manager.probeUrl!("https://youtu.be/abc");
        const pending = yield* Effect.all([probe, probe], { concurrency: "unbounded" }).pipe(
          Effect.forkChild,
        );
        yield* Deferred.await(started);
        const lock = yield* manager.beginBinaryUpdate("yt-dlp");
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(pending);
        expect(lock).toBe("downloads-active");
        expect(commands).toHaveLength(1);
        expect(yield* manager.beginBinaryUpdate("yt-dlp")).toBe("started");
        yield* manager.endBinaryUpdate;
      }).pipe(
        Effect.provide(makeProbeLayer(commands, { beforeExit: wait })),
        Effect.timeout("2 seconds"),
      ),
    );
  });

  test("DownloadManager parses JSON before_dl/after_move with playlist counters and runs probeUrl", async () => {
    const commands: string[][] = [];
    const layer = makeTestDeps((command) => {
      const args = command._tag === "StandardCommand" ? command.args.map(String) : [];
      commands.push(args);
      if (args.includes("--dump-single-json")) {
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(5101),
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
                JSON.stringify({
                  _type: "playlist",
                  title: "Demo Playlist",
                  playlist_count: 2,
                  entries: [
                    { id: "v1", title: "Track One", duration: 120 },
                    { id: "v2", title: "Track Two", duration: 90 },
                  ],
                }),
              ),
            ),
            stderr: Stream.empty,
            all: Stream.empty,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          }),
        );
      }
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(5102),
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
                'before_dl:{"title":"Song | Remix","thumbnail":"https://img.example/t.jpg","duration":180,"filesize":2048,"playlistIndex":2,"playlistCount":5}',
                'after_move:"/tmp/downloads/2 - Song | Remix.mp3"',
              ].join("\n") + "\n",
            ),
          ),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    const { probe, events } = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        yield* prefs.set("base.network", {
          userAgent: "test-agent",
          referer: "https://example.org/",
        });
        yield* prefs.set("base.geoRestriction", { geoVerificationProxy: "http://localhost:1234" });
        yield* prefs.set("base.extractor.playerClient", "android");
        const probeResult = yield* manager.probeUrl!("https://www.youtube.com/playlist?list=PL1");

        const collected: DownloadEvent[] = [];
        const watcher = yield* bus.subscribe.pipe(
          Stream.tap((e) => Effect.sync(() => collected.push(e))),
          Stream.takeUntil((e) => e._tag === "DownloadComplete"),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/playlist?list=PL1", {
          playlistItems: "2",
        });
        yield* Fiber.join(watcher);
        return { probe: probeResult, events: collected };
      }).pipe(Effect.provide(layer)),
    );

    expect(commands).toHaveLength(2);
    for (const args of commands) {
      expect(args[args.indexOf("--user-agent") + 1]).toBe("test-agent");
      expect(args[args.indexOf("--referer") + 1]).toBe("https://example.org/");
      expect(args[args.indexOf("--geo-verification-proxy") + 1]).toBe("http://localhost:1234");
      expect(args[args.indexOf("--extractor-args") + 1]).toBe(
        "youtube:player_client=default,android",
      );
    }
    expect(probe.isPlaylist).toBe(true);
    expect(probe.title).toBe("Demo Playlist");
    expect(probe.entries).toHaveLength(2);

    const start = events.find((e) => e._tag === "DownloadStart");
    expect(start?._tag === "DownloadStart" ? start.name : "").toBe("Song | Remix");
    expect(start?._tag === "DownloadStart" ? start.playlistIndex : 0).toBe(2);
    expect(start?._tag === "DownloadStart" ? start.playlistCount : 0).toBe(5);
    const done = events.find((e) => e._tag === "DownloadComplete");
    expect(done?._tag === "DownloadComplete" ? done.filePath : "").toBe(
      "/tmp/downloads/2 - Song | Remix.mp3",
    );
  });

  test.each([false, true])(
    "cancel cleans .part files and skips online check with proxy (pause first: %s)",
    async (pauseFirst) => {
      const outDir = mkdtempSync(join(tmpdir(), "grabbr-cancel-part-"));
      tempDirs.push(outDir);
      const targetPath = join(outDir, "partial.mp4");
      writeFileSync(`${targetPath}.part`, "partial");
      writeFileSync(`${targetPath}.ytdl`, "{}");
      let onlineChecked = false;
      const started = Deferred.makeUnsafe<void>();

      const layer = makeTestDeps(
        () => {
          const gate = Deferred.makeUnsafe<void>();
          return Effect.succeed(
            ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(5200),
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
                  return encode(`[download] Destination: ${targetPath}\n`);
                }),
              ).pipe(Stream.concat(Stream.never)),
              stderr: Stream.empty,
              all: Stream.never,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
              unref: Effect.succeed(Effect.void),
            }),
          );
        },
        {
          pauseViaInterrupt: true,
          checkOnline: () =>
            Effect.sync(() => {
              onlineChecked = true;
              return false;
            }),
        },
      );

      await Effect.runPromise(
        Effect.gen(function* () {
          const manager = yield* DownloadManager;
          const prefs = yield* PreferencesRepository;
          yield* prefs.set("base.filesystem.output", outDir);
          yield* prefs.set("base.network.proxy", "http://127.0.0.1:8080");
          const id = yield* manager.startDownload("https://vimeo.com/123456");
          yield* Deferred.await(started);
          yield* Effect.sleep("20 millis");
          if (pauseFirst) {
            yield* manager.pauseDownload(id);
            expect(existsSync(`${targetPath}.part`)).toBe(true);
          }
          yield* manager.cancelDownload(id);
          yield* Effect.sleep("30 millis");
        }).pipe(Effect.provide(layer)),
      );

      expect(onlineChecked).toBe(false);
      expect(existsSync(`${targetPath}.part`)).toBe(false);
      expect(existsSync(`${targetPath}.ytdl`)).toBe(false);
    },
  );

  test("DownloadManager fails fast on invalid re-encode container/codec pairing", async () => {
    let spawned = false;
    const layer = makeTestDeps(() => {
      spawned = true;
      return Effect.die("Should not spawn");
    });

    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");
        yield* prefs.set("type", MediaTypeEnum.VIDEO);
        yield* prefs.set("video.custom.postProcessing.postProcessorArgs.enabled", true);
        yield* prefs.set("video.custom.postProcessing.remuxVideo", "webm");

        const collected: DownloadEvent[] = [];
        const watcher = yield* bus.subscribe.pipe(
          Stream.take(1),
          Stream.runForEach((e) => Effect.sync(() => collected.push(e))),
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
        yield* Fiber.join(watcher);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(spawned).toBe(false);
    expect(events[0]?._tag).toBe("DownloadError");
  });

  test("DownloadManager stages temp files per job and cleans them on cancel, error, and startup", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "grabbr-stage-out-"));
    const staleDir = mkdtempSync(join(tmpdir(), "grabbr-stage-stale-"));
    const regDir = mkdtempSync(join(tmpdir(), "grabbr-stage-reg-"));
    tempDirs.push(outDir, staleDir, regDir);
    const registryPath = join(regDir, "staging-roots.json");

    // Seed stale crash leftovers in both outDir and an old registered root, plus a non-UUID folder that must stay untouched.
    const staleJobA = "11111111-1111-1111-1111-111111111111";
    const staleJobB = "22222222-2222-2222-2222-222222222222";
    const nonUuidEntry = join(resolveStagingRoot(outDir), "keep-me");
    mkdirSync(resolveStagingDir(outDir, staleJobA), { recursive: true });
    writeFileSync(join(resolveStagingDir(outDir, staleJobA), "leftover.part"), "junk");
    mkdirSync(nonUuidEntry, { recursive: true });
    mkdirSync(resolveStagingDir(staleDir, staleJobB), { recursive: true });
    writeFileSync(join(resolveStagingDir(staleDir, staleJobB), "stray.webm"), "junk");
    writeFileSync(registryPath, JSON.stringify([staleDir]));

    let seenArgs: string[] = [];
    let attempt = 0;
    const cancelStarted = Deferred.makeUnsafe<void>();
    const layer = makeTestDeps(
      (command) => {
        attempt++;
        const cmd = command as unknown as { args?: string[] };
        seenArgs = cmd.args ?? [];
        const pathsIdx = seenArgs.indexOf("--paths");
        const tempArg = seenArgs.find((arg) => arg.startsWith("temp:"));
        if (tempArg && pathsIdx >= 0) {
          const tempPath = tempArg.slice("temp:".length);
          mkdirSync(tempPath, { recursive: true });
          writeFileSync(join(tempPath, "stream.f137.mp4.part"), "partial");
          writeFileSync(join(tempPath, "thumb.webp"), "thumb");
        }
        if (attempt === 1) {
          const gate = Deferred.makeUnsafe<void>();
          return Effect.succeed(
            ChildProcessSpawner.makeHandle({
              pid: ChildProcessSpawner.ProcessId(6101),
              exitCode: Deferred.await(gate).pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
              exitStatus: Deferred.await(gate).pipe(
                Effect.as({ _tag: "Exited" as const, code: ChildProcessSpawner.ExitCode(0) }),
              ),
              isRunning: Effect.succeed(true),
              kill: () => Effect.sync(() => Deferred.doneUnsafe(gate, Effect.succeed(void 0))),
              stdin: Sink.drain,
              stdout: Stream.fromEffect(
                Effect.sync(() => {
                  Deferred.doneUnsafe(cancelStarted, Effect.succeed(void 0));
                  return encode("before_dl:Staged Video|NA|NA|NA\n");
                }),
              ).pipe(Stream.concat(Stream.never)),
              stderr: Stream.empty,
              all: Stream.never,
              getInputFd: () => Sink.drain,
              getOutputFd: () => Stream.empty,
              unref: Effect.succeed(Effect.void),
            }),
          );
        }
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(6102),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
            exitStatus: Effect.succeed({
              _tag: "Exited" as const,
              code: ChildProcessSpawner.ExitCode(1),
            }),
            isRunning: Effect.succeed(false),
            kill: () => Effect.void,
            stdin: Sink.drain,
            stdout: Stream.empty,
            stderr: Stream.make(encode("ERROR: Boom\n")),
            all: Stream.never,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          }),
        );
      },
      { stagingRegistryPath: registryPath },
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", outDir);

        yield* prefs.set("type", "video");
        yield* manager.cleanupStaleStaging;
        expect(existsSync(resolveStagingDir(outDir, staleJobA))).toBe(false);
        expect(existsSync(nonUuidEntry)).toBe(true);
        expect(existsSync(resolveStagingRoot(staleDir))).toBe(false);
        expect(existsSync(registryPath)).toBe(false);
        // Remove the non-UUID entry so subsequent cancel/error checks assert the empty root disappears.
        rmSync(nonUuidEntry, { recursive: true, force: true });

        // Cancel removes staging folder even without a Destination line.
        const cancelId = yield* manager.startDownload("https://vimeo.com/111111");
        yield* Deferred.await(cancelStarted);
        expect(existsSync(resolveStagingDir(outDir, cancelId))).toBe(true);
        yield* manager.cancelDownload(cancelId);
        yield* Effect.sleep("30 millis");
        expect(existsSync(resolveStagingRoot(outDir))).toBe(false);
        expect(existsSync(registryPath)).toBe(false);

        // Error also removes staging folder and empty .grabbr-tmp root.
        const errWatcher = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadError"),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://vimeo.com/222222");
        yield* Fiber.join(errWatcher);
        yield* Effect.sleep("30 millis");
        expect(existsSync(resolveStagingRoot(outDir))).toBe(false);
        expect(existsSync(registryPath)).toBe(false);
      }).pipe(Effect.provide(layer)),
    );

    const tempArg = seenArgs.find((arg) => arg.startsWith("temp:"))!;
    expect(tempArg.startsWith(`temp:${resolveStagingRoot(outDir)}`)).toBe(true);
    expect(seenArgs).toContain(`home:${join(tempArg.slice(5), "completed")}`);
    expect(seenArgs[seenArgs.indexOf("--output") + 1]).toBe(
      "%(playlist_title&Playlist - {}|.)s/%(playlist_index&{}-|)s%(title)s.%(ext)s",
    );
  });

  test("DownloadManager preserves staging folder during interrupt pause and cleans it on cancel", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "grabbr-stage-pause-"));
    tempDirs.push(outDir);
    const seenTempDirs: string[] = [];
    let spawnCount = 0;

    const layer = makeTestDeps(
      (command) => {
        spawnCount++;
        const cmd = command as unknown as { args?: string[] };
        const tempArg = (cmd.args ?? []).find((arg) => arg.startsWith("temp:"));
        const tempPath = tempArg?.slice("temp:".length) ?? "";
        seenTempDirs.push(tempPath);
        if (spawnCount === 1 && tempPath) {
          mkdirSync(tempPath, { recursive: true });
          writeFileSync(join(tempPath, "video.mp4.part"), "half-done");
        }
        const gate = Deferred.makeUnsafe<void>();
        return Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(6200 + spawnCount),
            exitCode: Deferred.await(gate).pipe(Effect.as(ChildProcessSpawner.ExitCode(0))),
            exitStatus: Deferred.await(gate).pipe(
              Effect.as({ _tag: "Exited" as const, code: ChildProcessSpawner.ExitCode(0) }),
            ),
            isRunning: Effect.succeed(true),
            kill: () => Effect.sync(() => Deferred.doneUnsafe(gate, Effect.succeed(void 0))),
            stdin: Sink.drain,
            stdout: Stream.make(encode("before_dl:Paused Staged|NA|NA|NA\n")).pipe(
              Stream.concat(Stream.never),
            ),
            stderr: Stream.empty,
            all: Stream.never,
            getInputFd: () => Sink.drain,
            getOutputFd: () => Stream.empty,
            unref: Effect.succeed(Effect.void),
          }),
        );
      },
      { pauseViaInterrupt: true },
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const bus = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("base.filesystem.output", outDir);

        const started = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadStart"),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        const id = yield* manager.startDownload("https://vimeo.com/333333");
        yield* Fiber.join(started);

        const paused = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadPaused"),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.pauseDownload(id);
        yield* Fiber.join(paused);
        yield* Effect.sleep("20 millis");

        const stagingDir = resolveStagingDir(outDir, id);
        expect(existsSync(join(stagingDir, "video.mp4.part"))).toBe(true);

        const resumed = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadResumed"),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.resumeDownload(id);
        yield* Fiber.join(resumed);
        yield* Effect.sleep("20 millis");
        expect(seenTempDirs).toEqual([stagingDir, stagingDir]);

        yield* manager.cancelDownload(id);
        yield* Effect.sleep("30 millis");
        expect(existsSync(resolveStagingRoot(outDir))).toBe(false);
      }).pipe(Effect.provide(layer)),
    );
  });

  test("DownloadManager applies per-download overrides without mutating stored preferences", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "grabbr-overrides-"));
    tempDirs.push(outDir);
    let seenArgs: string[] = [];

    const layer = makeTestDeps((command) => {
      const cmd = command as unknown as { args?: string[] };
      seenArgs = cmd.args ?? [];
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(6201),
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
              `before_dl:${JSON.stringify({ title: "Clip Test" })}\n` +
                `after_move:${JSON.stringify(join(outDir, "Clip Test [00-10 to 00-30].mp4"))}\n`,
            ),
          ),
          stderr: Stream.empty,
          all: Stream.never,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const prefsRepo = yield* PreferencesRepository;
        const bus = yield* DownloadEvents;
        yield* prefsRepo.set("base.filesystem.output", outDir);

        const done = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadComplete"),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://vimeo.com/444444", {
          overrides: {
            type: "video",
            clipStart: "10",
            clipEnd: "30",
            forceKeyframesAtCuts: true,
            audioLang: "ja",
          },
        });
        yield* Fiber.join(done);

        expect(seenArgs[seenArgs.indexOf("--download-sections") + 1]).toBe("*00:10-00:30");
        expect(seenArgs).toContain("--force-keyframes-at-cuts");
        expect(seenArgs[seenArgs.indexOf("--format") + 1]).toContain("language=ja");
        expect(seenArgs[seenArgs.indexOf("--output") + 1]).toBe(
          "%(playlist_title&Playlist - {}|.)s/%(playlist_index&{}-|)s%(title)s [00-10 to 00-30].%(ext)s",
        );

        const stored = yield* prefsRepo.getAll;
        expect(stored.type).toBe("audio");
        expect(stored.base.download?.downloadSections).toBeUndefined();
        expect(stored.video.custom.videoFormat.audioLang).toBeUndefined();

        const errEvent = yield* bus.subscribe.pipe(
          Stream.filter((e) => e._tag === "DownloadError"),
          Stream.take(1),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://vimeo.com/555555", {
          overrides: { clipStart: "02:00", clipEnd: "01:00" },
        });
        const errs = [...(yield* Fiber.join(errEvent))];
        expect(errs[0]?._tag === "DownloadError" ? errs[0].name : "").toBe(
          "Invalid download options",
        );
      }).pipe(Effect.provide(layer)),
    );
  });

  test("DownloadManager preserves metadata when before_dl JSON contains unquoted NA", async () => {
    const layer = makeTestDeps(() =>
      Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(5201),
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
                'before_dl:{"title":"Me at the zoo","thumbnail":"https://img.example/zoo.jpg","duration":19,"filesize":475961,"playlistIndex":NA,"playlistCount":NA}',
                'after_move:"/tmp/downloads/Me at the zoo.webm"',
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
        yield* prefs.set("base.filesystem.output", "/tmp/downloads");

        const collected: DownloadEvent[] = [];
        const watcher = yield* bus.subscribe.pipe(
          Stream.tap((e) => Effect.sync(() => collected.push(e))),
          Stream.takeUntil((e) => e._tag === "DownloadComplete"),
          Stream.runDrain,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://www.youtube.com/watch?v=jNQXAC9IVRw");
        yield* Fiber.join(watcher);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    const start = events.find((e) => e._tag === "DownloadStart");
    expect(start?._tag === "DownloadStart").toBe(true);
    if (start?._tag === "DownloadStart") {
      expect(start.name).toBe("Me at the zoo");
      expect(start.thumbnail).toBe("https://img.example/zoo.jpg");
      expect(start.duration).toBe(19);
      expect(start.totalBytes).toBe(475961);
      expect(start.playlistIndex).toBeUndefined();
      expect(start.playlistCount).toBeUndefined();
    }
  });
});
