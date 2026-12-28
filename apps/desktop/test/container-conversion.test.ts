import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Effect, Fiber, Layer, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { BinaryResolver } from "../src/main/services/BinaryResolver.ts";
import { type DownloadEvent, DownloadEvents } from "../src/main/services/DownloadEvents.ts";
import { DownloadManager } from "../src/main/services/DownloadManager.ts";
import { PreferencesRepository } from "../src/main/services/PreferencesRepository.ts";

describe("video container conversion", () => {
  let dir: string;
  let source: string;
  let target: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "grabbr-convert-"));
    source = join(dir, "sample.mkv");
    target = join(dir, "sample.mp4");
    writeFileSync(source, "original");
  });

  afterEach(() => rmSync(dir, { force: true, recursive: true }));

  const run = async (
    options: {
      reencode?: boolean;
      useMkv?: boolean;
      stage?: boolean;
      nested?: boolean;
      archive?: boolean;
      keepHdr?: boolean;
      keep?: boolean;
      existing?: string;
      playlistItem?: number;
      nextFile?: string;
      badProbe?: boolean;
      collision?: boolean;
      overwrite?: boolean;
      saveAsPath?: string;
    } = {},
  ) => {
    const conversions: string[][] = [];
    const downloadArchivePath = join(dir, "archive.txt");
    let downloadArgs: string[] = [];
    const spawner = ChildProcessSpawner.make((cmd) => {
      if (cmd._tag !== "StandardCommand") throw new Error("Expected a standard command");
      const args = cmd.args.map(String);
      let stdout = "";
      if (cmd.command === "yt-dlp") {
        downloadArgs = args;
        let input = source;
        if (options.stage) {
          const readyDir = args.find((arg) => arg.startsWith("home:"))!.slice(5);
          const home = options.nested ? join(readyDir, "playlist") : readyDir;
          mkdirSync(home, { recursive: true });
          input = join(home, "sample.mkv");
          writeFileSync(input, options.overwrite ? "different video" : "original");
        }
        if (options.archive) {
          const path = args[args.indexOf("--download-archive") + 1]!;
          expect(readFileSync(path, "utf8")).toBe("test other\n");
          appendFileSync(path, "test sample\n");
          appendFileSync(downloadArchivePath, "test concurrent\n");
        }
        if (options.existing) {
          stdout += `[download] ${options.existing} has already been downloaded\nafter_move:${options.existing}\n`;
        }
        stdout += `[download] Destination: ${input}\n`;
        if (options.playlistItem) {
          stdout += `before_dl:{"title":"Track","playlistIndex":1,"playlistCount":3}\n`;
          stdout += `after_move:${JSON.stringify({ path: input, playlistIndex: options.playlistItem })}\n`;
        } else {
          stdout += `after_move:${input}\n`;
        }
        if (options.nextFile) stdout += `after_move:${options.nextFile}\n`;
      } else if (cmd.command === "ffprobe") {
        stdout = options.badProbe
          ? "{}"
          : JSON.stringify({
              streams: [
                { index: 0, codec_type: "audio", codec_name: "aac" },
                {
                  index: 1,
                  codec_type: "video",
                  codec_name: "h264",
                  color_transfer: options.keepHdr ? "smpte2084" : undefined,
                },
                {
                  index: 2,
                  codec_type: "video",
                  codec_name: "mjpeg",
                  disposition: { attached_pic: 1 },
                },
                { index: 3, codec_type: "video", codec_name: "hevc" },
                { index: 4, codec_type: "audio", codec_name: "vorbis" },
              ],
            });
      } else if (cmd.command === "ffmpeg" && !args.includes("-filters")) {
        conversions.push(args);
        if (options.collision) writeFileSync(target, "concurrent download");
        writeFileSync(args.at(-1)!, "converted");
      }
      return Effect.succeed(
        ChildProcessSpawner.makeHandle({
          pid: ChildProcessSpawner.ProcessId(4001),
          exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
          exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(0) }),
          isRunning: Effect.succeed(false),
          kill: () => Effect.void,
          stdin: Sink.drain,
          stdout: Stream.make(new TextEncoder().encode(stdout)),
          stderr: Stream.empty,
          all: Stream.empty,
          getInputFd: () => Sink.drain,
          getOutputFd: () => Stream.empty,
          unref: Effect.succeed(Effect.void),
        }),
      );
    });
    const deps = Layer.mergeAll(
      Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(spawner),
      Layer.succeed(BinaryResolver)({
        paths: Effect.succeed({ ytDlp: "yt-dlp", ffmpeg: "ffmpeg", ffprobe: "ffprobe" }),
        resolveBinary: Effect.succeed,
      }),
      PreferencesRepository.makeLayer(":memory:"),
      DownloadEvents.layer,
    );
    const layer = DownloadManager.makeLayer({
      downloadArchivePath,
      checkOnline: () => Effect.succeed(true),
    }).pipe(Layer.provideMerge(deps));
    const event = await Effect.runPromise(
      Effect.gen(function* () {
        const manager = yield* DownloadManager;
        const events = yield* DownloadEvents;
        const prefs = yield* PreferencesRepository;
        yield* prefs.set("type", "video");
        yield* prefs.set("base.filesystem.output", dir);
        if (options.archive) yield* prefs.set("base.videoSelection.useDownloadArchive", true);
        if (options.useMkv) yield* prefs.set("video.custom.videoFormat.mergeOutputFormat", "mkv");
        if (options.keep) yield* prefs.set("video.custom.postProcessing.keepVideo", true);
        if (options.reencode) {
          yield* prefs.set("video.custom.postProcessing.postProcessorArgs.enabled", true);
          yield* prefs.set(
            "video.custom.postProcessing.postProcessorArgs.keepHdr",
            options.keepHdr ?? false,
          );
          yield* prefs.set(
            "video.custom.postProcessing.postProcessorArgs.cpu.videoCodec",
            "libx265",
          );
        }
        const terminal = yield* events.subscribe.pipe(
          Stream.filter((e: DownloadEvent) =>
            ["DownloadComplete", "DownloadExists", "DownloadError"].includes(e._tag),
          ),
          Stream.runHead,
          Effect.forkChild,
        );
        yield* Effect.yieldNow;
        yield* manager.startDownload("https://example.org/sample", {
          overwrite: options.overwrite,
          saveAsPath: options.saveAsPath,
        });
        return yield* Fiber.join(terminal);
      }).pipe(Effect.provide(layer), Effect.timeout("3 seconds")),
    );
    if (event._tag !== "Some") throw new Error("No terminal event");
    return { event: event.value, conversions, downloadArgs };
  };

  test("a failed conversion returns the staged original to the output folder", async () => {
    rmSync(source);
    const { event } = await run({ stage: true, badProbe: true });
    expect(event._tag).toBe("DownloadError");
    expect(await Bun.file(source).text()).toBe("original");
    expect(await Bun.file(target).exists()).toBe(false);
  });

  test("recovery keeps both the failed input and a different file at its path", async () => {
    writeFileSync(source, "previous download");
    const { event } = await run({ stage: true, badProbe: true });
    expect(event._tag).toBe("DownloadError");
    expect(await Bun.file(source).text()).toBe("previous download");
    expect(await Bun.file(join(dir, "sample (2).mkv")).text()).toBe("original");
  });

  test("an occupied playlist folder cannot cause cleanup to erase a completed input", async () => {
    const blocked = join(dir, "playlist");
    writeFileSync(blocked, "unrelated");
    const { event } = await run({ stage: true, nested: true, badProbe: true });
    if (event._tag !== "DownloadError") throw new Error("Expected a conversion error");
    const recovery = join(dir, "Grabbr recovery " + event.id);
    expect(event.msg).toContain(recovery);
    expect(await Bun.file(join(recovery, "playlist", "sample.mkv")).text()).toBe("original");
    expect(await Bun.file(blocked).text()).toBe("unrelated");
  });

  test("keeping an original works even if a previous backup already exists", async () => {
    const backup = join(dir, "sample.original.mkv");
    writeFileSync(backup, "previous backup");
    const { event } = await run({
      stage: true,
      overwrite: true,
      keep: true,
      reencode: true,
      useMkv: true,
    });
    expect(event).toMatchObject({ _tag: "DownloadComplete", filePath: source });
    expect(await Bun.file(source).text()).toBe("converted");
    expect(await Bun.file(backup).text()).toBe("previous backup");
    expect(await Bun.file(join(dir, "sample.original (2).mkv")).text()).toBe("different video");
  });

  test("a playlist conflict points to the existing output and discards the private intermediate", async () => {
    rmSync(source);
    writeFileSync(target, "saved");
    const nextFile = join(dir, "next.mp4");
    writeFileSync(nextFile, "next");
    const { event } = await run({ stage: true, nextFile });
    expect(event).toMatchObject({ _tag: "DownloadComplete", filePath: target, playlistCount: 2 });
    expect(await Bun.file(source).exists()).toBe(false);
    expect(await Bun.file(target).text()).toBe("saved");
  });

  for (const badProbe of [true, false]) {
    test(`records an archive entry only after successful conversion (badProbe=${badProbe})`, async () => {
      const archive = join(dir, "archive.txt");
      writeFileSync(archive, "test other\n");
      const { event } = await run({ archive: true, badProbe, stage: true });
      expect(event._tag).toBe(badProbe ? "DownloadError" : "DownloadComplete");
      expect(await Bun.file(archive).text()).toBe(
        "test other\ntest concurrent\n" + (badProbe ? "" : "test sample\n"),
      );
    });
  }

  test("re-encodes an already matching container once and retains HDR on request", async () => {
    rmSync(source);
    const { event, conversions, downloadArgs } = await run({
      stage: true,
      keepHdr: true,
      reencode: true,
      useMkv: true,
    });
    expect(event).toMatchObject({ _tag: "DownloadComplete", filePath: source });
    expect(downloadArgs).not.toContain("--recode-video");
    const encodes = conversions.filter(
      (args) => args.includes("-c:v:0") && args.includes("libx265"),
    );
    expect(encodes).toHaveLength(1);
    expect(encodes[0]!.join(" ")).not.toMatch(/zscale|tonemap|bt709/);
    expect(await Bun.file(source).text()).toBe("converted");
  });

  test("preserves every video track and transcodes only incompatible audio tracks", async () => {
    const { event, conversions } = await run({ keep: true });
    expect(event).toMatchObject({ _tag: "DownloadComplete", filePath: target });
    const args = conversions[0]!;
    expect(args).toContain("0:3");
    expect(args[args.indexOf("-c:v:2") + 1]).toBe("copy");
    expect(args[args.indexOf("-c:a") + 1]).toBe("copy");
    expect(args[args.indexOf("-c:a:1") + 1]).toBe("aac");
    expect(await Bun.file(source).text()).toBe("original");
    expect(await Bun.file(target).text()).toBe("converted");
  });

  test("MKV uses native cover attachments, not a one-frame video track", async () => {
    source = join(dir, "source.mp4");
    writeFileSync(source, "source");
    const { event, conversions } = await run({ useMkv: true });
    expect(event._tag).toBe("DownloadComplete");
    expect(conversions).toHaveLength(2);
    const [extract, mux] = conversions;
    expect(extract).toContain("0:2");
    expect(mux).not.toContain("0:2");
    expect(mux![mux!.indexOf("-attach") + 1]).toBe(extract!.at(-1));
    expect(mux).toContain("filename=cover.jpg");
    expect(mux).toContain("mimetype=image/jpeg");
  });

  test("in-place re-encoding keeps the requested original", async () => {
    const { event } = await run({ useMkv: true, keep: true, reencode: true });
    expect(event).toMatchObject({ _tag: "DownloadComplete", filePath: source });
    expect(await Bun.file(join(dir, "sample.original.mkv")).text()).toBe("original");
    expect(await Bun.file(source).text()).toBe("converted");
  });

  for (const reencode of [false, true]) {
    const label = reencode ? "re-encoding" : "remuxing";
    test(`${label} does not clobber an existing destination`, async () => {
      writeFileSync(target, "existing");
      const { event, conversions } = await run({ reencode });
      expect(await Bun.file(target).text()).toBe("existing");
      expect(await Bun.file(source).text()).toBe("original");
      expect(event).toMatchObject({ _tag: "DownloadExists", filePath: target });
      expect(conversions).toHaveLength(0);
    });

    test(`${label} skips pre-existing files in mixed playlists`, async () => {
      const existing = join(dir, "existing.mkv");
      writeFileSync(existing, "do not change");
      const { event, conversions } = await run({ existing, reencode });
      expect(event._tag).toBe("DownloadComplete");
      expect(conversions).toHaveLength(1);
      expect(conversions[0]).toContain("0:3");
      expect(await Bun.file(existing).text()).toBe("do not change");
      expect(await Bun.file(target).text()).toBe("converted");
    });

    test(`${label} stops on unusable stream metadata`, async () => {
      const { event, conversions } = await run({ badProbe: true, reencode });
      expect(event._tag).toBe("DownloadError");
      expect(conversions).toHaveLength(0);
      expect(await Bun.file(source).text()).toBe("original");
    });
  }

  test("a simultaneous download cannot be replaced during conversion", async () => {
    const { event } = await run({ collision: true });
    expect(await Bun.file(target).text()).toBe("concurrent download");
    expect(await Bun.file(source).text()).toBe("original");
    expect(event._tag).toBe("DownloadExists");
  });

  test("uses the original playlist index for a conflict after a filtered download", async () => {
    writeFileSync(target, "existing");
    const { event } = await run({ playlistItem: 6 });
    expect(event).toMatchObject({ _tag: "DownloadExists", filePath: target, playlistItem: 6 });
    expect(await Bun.file(target).text()).toBe("existing");
  });

  test("a conflict in a playlist keeps both files and continues converting later entries", async () => {
    const nextFile = join(dir, "second.mkv");
    writeFileSync(target, "existing");
    writeFileSync(nextFile, "second");
    const { event, conversions } = await run({ nextFile });
    expect(event).toMatchObject({ _tag: "DownloadComplete", playlistCount: 2 });
    expect(conversions).toHaveLength(1);
    expect(await Bun.file(target).text()).toBe("existing");
    expect(await Bun.file(source).text()).toBe("original");
    expect(await Bun.file(join(dir, "second.mp4")).text()).toBe("converted");
  });

  for (const useMkv of [true, false]) {
    test(`Replace cannot overwrite a different output after settings change (useMkv=${useMkv})`, async () => {
      writeFileSync(target, "existing mp4");
      const { event } = await run({
        stage: true,
        overwrite: true,
        saveAsPath: join(dir, "other.mp4"),
        useMkv,
      });
      expect(event).toMatchObject({ _tag: "DownloadExists", filePath: useMkv ? source : target });
      expect(await Bun.file(source).text()).toBe("original");
      expect(await Bun.file(target).text()).toBe("existing mp4");
    });
  }

  test("an explicit overwrite publishes the final path and removes the intermediate", async () => {
    writeFileSync(target, "existing");
    const { event } = await run({ overwrite: true });
    expect(event).toMatchObject({ _tag: "DownloadComplete", filePath: target });
    expect(await Bun.file(source).exists()).toBe(false);
    expect(await Bun.file(target).text()).toBe("converted");
  });
});
