import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import type { BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { Effect, Fiber, Layer, Stream } from "effect";

import { makeCoreAppLayer, StartupStatus } from "../src/main/runtime.ts";
import { BinaryResolver } from "../src/main/services/BinaryResolver.ts";
import { BinarySetup, parseSha256Sums } from "../src/main/services/BinarySetup.ts";
import { DesktopBridge } from "../src/main/services/DesktopBridge.ts";
import { NodeChildProcessSpawnerLayer } from "../src/main/services/NodeChildProcessSpawner.ts";
import { PreferencesRepository } from "../src/main/services/PreferencesRepository.ts";
import { SystemEncoders } from "../src/main/services/SystemEncoders.ts";

const fakeBinary = (label: string, exitCode = 0) =>
  `#!/bin/sh\necho "${label} 1.0.0"\nexit ${exitCode}\n`;

const writeFakeBinary = (dir: string, name: string, label: string, exitCode = 0) => {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, fakeBinary(label, exitCode));
  chmodSync(file, 0o755);
  return file;
};

const makeLayer = (
  binDir: string,
  options: {
    userDataDir?: string;
    ffmpegBinDir?: string;
    ytDlpUrl?: string;
    ffmpegUrl?: string;
    minVersions?: {
      readonly ytDlp: string | null;
      readonly ffmpeg: { readonly release: string | null; readonly gitDate: string | null };
    };
  } = {},
) =>
  BinarySetup.makeLayer({
    binDir,
    ffmpegBinDir: options.ffmpegBinDir ?? binDir,
    ...options,
  }).pipe(Layer.provide(NodeChildProcessSpawnerLayer));

const serveBytes = (bytes: Uint8Array<ArrayBuffer>) => {
  const server = Bun.serve({ port: 0, fetch: () => new Response(bytes) });
  return { server, url: `http://localhost:${server.port}/download` };
};

describe("BinarySetup", () => {
  const tempDirs: string[] = [];
  const servers: Array<ReturnType<typeof Bun.serve>> = [];

  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "grabbr-bin-setup-"));
    tempDirs.push(dir);
    return dir;
  };

  const makePathWithTar = (workDir: string): string => {
    const dir = join(workDir, "path-with-tar");
    mkdirSync(dir, { recursive: true });
    for (const tool of ["tar", "xz"]) {
      const bin = Bun.which(tool);
      if (bin) {
        symlinkSync(bin, join(dir, tool));
      }
    }
    return dir;
  };

  const withIsolatedPath = async <T>(pathValue: string, fn: () => Promise<T>): Promise<T> => {
    const originalPath = process.env["PATH"];
    process.env["PATH"] = pathValue;
    try {
      return await fn();
    } finally {
      process.env["PATH"] = originalPath;
    }
  };

  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.stop(true);
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reports both binaries missing in an empty directory", async () => {
    const workDir = makeTempDir();
    const binDir = join(workDir, "bin");
    const layer = makeLayer(binDir);

    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      const status = await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          return yield* setup.getStatus;
        }).pipe(Effect.provide(layer)),
      );

      expect(status).toMatchObject({ ffmpeg: false, ytDlp: false });
    });
  });

  test("setup reports the first complete FFmpeg installation on PATH", async () => {
    const partial = makeTempDir();
    const bin = makeTempDir();
    writeFakeBinary(partial, "ffmpeg", "ffmpeg");
    const ffmpegPath = writeFakeBinary(bin, "ffmpeg", "ffmpeg");
    const ffprobePath = writeFakeBinary(bin, "ffprobe", "ffprobe");
    const layer = makeLayer(makeTempDir());
    await withIsolatedPath([partial, bin].join(delimiter), async () => {
      const status = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(layer)),
      );
      expect(status).toMatchObject({ ffmpeg: true, ffmpegPath, ffprobePath });
    });
  });

  test("startup, encoder detection and downloads use the same working FFmpeg pair", async () => {
    const userDataDir = makeTempDir();
    const binDir = join(userDataDir, "bin");
    const shared = makeTempDir();
    const broken = makeTempDir();
    const working = makeTempDir();
    const codec = process.platform === "darwin" ? "h264_videotoolbox" : "h264_nvenc";
    const gpu =
      process.platform === "darwin" ? FFmpegEncoderEnum.VIDEOTOOLBOX : FFmpegEncoderEnum.NVIDIA;
    writeFakeBinary(binDir, "yt-dlp", "yt-dlp");
    for (const dir of [shared, broken, working]) {
      writeFileSync(
        join(dir, "ffmpeg"),
        `#!/bin/sh
echo "$@" >> "$0.log"
case "$1 $2" in
  "-version ") echo 'ffmpeg version 7.1' ;;
  "-hide_banner -encoders") echo ' V....D libx264'; echo ' V....D ${codec}' ;;
  "-hide_banner -filters") echo ' .S. zscale V->V' ;;
esac
`,
        { mode: 0o755 },
      );
      writeFakeBinary(dir, "ffprobe", "ffprobe", dir === broken ? 1 : 0);
    }
    const resolver = BinaryResolver.makeLayerNoDeps({ userDataDir, ffmpegBinDir: shared });
    const cachePath = join(userDataDir, "probe.json");
    const layer = makeCoreAppLayer({
      dbPath: ":memory:",
      binaryResolverLayer: resolver,
      binarySetupLayer: BinarySetup.makeLayer({
        binDir,
        userDataDir,
        ffmpegBinDir: shared,
        checkResolverFallback: true,
      }),
      systemEncodersLayer: SystemEncoders.makeLayer({ driDir: userDataDir, cachePath }).pipe(
        Layer.provide(NodeChildProcessSpawnerLayer),
        Layer.provide(resolver),
      ),
      desktopBridgeLayer: Layer.succeed(DesktopBridge)({
        selectFolder: Effect.succeed(null),
        selectFile: () => Effect.succeed(null),
        pickFfmpegInstallDir: () => Effect.succeed(null),
        pickExistingFfmpeg: () => Effect.succeed(null),
        showItemInFolder: () => Effect.void,
        openExternalUrl: () => Effect.void,
        applyUpdate: Effect.void,
        getLocalVersion: Effect.succeed("test"),
        getLocalChannel: Effect.succeed("dev"),
        startAutoUpdater: () => Effect.void,
      }),
    });
    await withIsolatedPath([broken, working].join(delimiter), () =>
      Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          const binaries = yield* BinaryResolver;
          const startup = yield* StartupStatus;
          const repo = yield* PreferencesRepository;
          const changed = Stream.runHead(startup.encoderChanges);
          expect((yield* repo.getAll).supportedEncoders).toEqual([FFmpegEncoderEnum.CPU]);
          const [status] = yield* Effect.all([setup.getStatus, changed, setup.getFfmpegVersion], {
            concurrency: "unbounded",
          });
          expect(yield* binaries.paths).toMatchObject({
            ffmpeg: status.ffmpegPath,
            ffprobe: status.ffprobePath,
          });
          expect(status.ffmpegPath).toBe(join(working, "ffmpeg"));
          expect((yield* repo.getAll).supportedEncoders).toContain(gpu);
          expect(JSON.parse(readFileSync(cachePath, "utf8")).ffmpegPath).toBe(status.ffmpegPath);
          expect(readFileSync(join(broken, "ffmpeg.log"), "utf8")).toBe("-version\n");

          // A different installation can support a different set of encoders.
          yield* repo.set("video.custom.postProcessing.postProcessorArgs.encoder", gpu);
          writeFakeBinary(working, "ffmpeg", " V....D libx264");
          yield* startup.refreshEncoders;
          yield* changed;
          const prefs = yield* repo.getAll;
          expect(prefs.supportedEncoders).toEqual([FFmpegEncoderEnum.CPU]);
          expect(prefs.video.custom.postProcessing.postProcessorArgs.encoder).toBe(
            FFmpegEncoderEnum.CPU,
          );
        }).pipe(Effect.provide(layer), Effect.timeout("3 seconds")),
      ),
    );
  });

  test("detects working binaries and rejects broken ones", async () => {
    const workDir = makeTempDir();
    const binDir = join(workDir, "bin");
    writeFakeBinary(binDir, "ffmpeg", "ffmpeg");
    writeFakeBinary(binDir, "ffprobe", "ffprobe");
    writeFakeBinary(binDir, "yt-dlp", "yt-dlp");

    const layer = makeLayer(binDir);
    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      const status = await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          return yield* setup.getStatus;
        }).pipe(Effect.provide(layer)),
      );
      expect(status).toMatchObject({ ffmpeg: true, ytDlp: true });

      writeFakeBinary(binDir, "yt-dlp", "yt-dlp", 1);
      const brokenStatus = await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          return yield* setup.getStatus;
        }).pipe(Effect.provide(layer)),
      );
      expect(brokenStatus).toMatchObject({ ffmpeg: true, ytDlp: false });
    });
  });

  test("setupYtDlp downloads, installs and verifies yt-dlp", async () => {
    const workDir = makeTempDir();
    const binDir = join(workDir, "bin");
    const { server, url } = serveBytes(new TextEncoder().encode(fakeBinary("yt-dlp")));
    servers.push(server);

    const layer = makeLayer(binDir, { ytDlpUrl: url });
    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          yield* setup.setupYtDlp;
          const status = yield* setup.getStatus;
          expect(status.ytDlp).toBe(true);
          expect(status.ffmpeg).toBe(false);
        }).pipe(Effect.provide(layer)),
      );
    });

    expect(existsSync(join(binDir, "yt-dlp"))).toBe(true);
  });

  test("managed yt-dlp installs pin both binary and checksum to the saved channel", async () => {
    const binDir = join(makeTempDir(), "bin");
    const layer = makeLayer(binDir).pipe(
      Layer.provideMerge(PreferencesRepository.makeLayer(":memory:")),
    );
    const releases = "https://github.com/yt-dlp/yt-dlp-nightly-builds/releases";
    const payload = fakeBinary("yt-dlp");
    const digest = new Bun.CryptoHasher("sha256").update(payload).digest("hex");
    const manifest = ["yt-dlp_macos", "yt-dlp_linux", "yt-dlp_linux_aarch64"]
      .map((file) => `${digest}  ${file}`)
      .join("\n");
    const mockFetch = spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Unexpected download"))
      .mockResolvedValueOnce(Response.redirect(`${releases}/tag/2026.06.05.232701`))
      .mockResolvedValueOnce(new Response(payload))
      .mockResolvedValueOnce(new Response(manifest));
    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const prefs = yield* PreferencesRepository;
          const setup = yield* BinarySetup;
          yield* prefs.set("base.general.updateChannel", "nightly");
          yield* setup.setupYtDlp;
        }).pipe(Effect.provide(layer)),
      );
      const urls = mockFetch.mock.calls.map(([url]) => String(url));
      expect(urls[0]).toBe(`${releases}/latest`);
      expect(urls[1]).toStartWith(`${releases}/download/2026.06.05.232701/yt-dlp`);
      expect(urls[2]).toBe(`${releases}/download/2026.06.05.232701/SHA2-256SUMS`);
    } finally {
      mockFetch.mockRestore();
    }
  });

  test("setupYtDlp leaves nothing behind when the download fails", async () => {
    const binDir = join(makeTempDir(), "bin");
    mkdirSync(binDir, { recursive: true });
    const server = Bun.serve({ port: 0, fetch: () => new Response("nope", { status: 404 }) });
    servers.push(server);

    const layer = makeLayer(binDir, { ytDlpUrl: `http://localhost:${server.port}/missing` });
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const setup = yield* BinarySetup;
        return yield* Effect.result(setup.setupYtDlp);
      }).pipe(Effect.provide(layer)),
    );

    expect(result._tag).toBe("Failure");
    expect(existsSync(join(binDir, "yt-dlp"))).toBe(false);
  });

  test("setupFfmpeg extracts ffmpeg and ffprobe from a tar.xz archive", async () => {
    const workDir = makeTempDir();
    const srcDir = join(workDir, "src");
    writeFakeBinary(srcDir, "ffmpeg", "ffmpeg");
    writeFakeBinary(srcDir, "ffprobe", "ffprobe");
    const archive = join(workDir, "ffmpeg.tar.xz");
    const tarResult = Bun.spawnSync(["tar", "-cJf", archive, "-C", srcDir, "ffmpeg", "ffprobe"]);
    expect(tarResult.exitCode).toBe(0);

    const { server, url } = serveBytes(await Bun.file(archive).bytes());
    servers.push(server);

    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const sharedDir = join(workDir, "shared-ffmpeg");
    const layer = makeLayer(binDir, { userDataDir, ffmpegBinDir: sharedDir, ffmpegUrl: url });
    await withIsolatedPath(makePathWithTar(workDir), async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          yield* setup.setupFfmpeg();
          const status = yield* setup.getStatus;
          expect(status.ffmpeg).toBe(true);
          expect(status.ffmpegSource).toBe("managed");
          expect(status.ffmpegPath).toBe(join(sharedDir, "ffmpeg"));
          expect(status.ytDlp).toBe(false);
        }).pipe(Effect.provide(layer)),
      );
    });

    expect(existsSync(join(sharedDir, "ffmpeg"))).toBe(true);
    expect(existsSync(join(sharedDir, "ffprobe"))).toBe(true);
    expect(existsSync(join(binDir, "ffmpeg"))).toBe(false);
  });

  test("setupFfmpeg with targetDir creates ffmpeg subdir, saves toolchain.json, and cleans legacy ffmpeg without touching yt-dlp", async () => {
    const workDir = makeTempDir();
    const srcDir = join(workDir, "src");
    writeFakeBinary(srcDir, "ffmpeg", "ffmpeg version 9.1");
    writeFakeBinary(srcDir, "ffprobe", "ffprobe version 9.1");
    const archive = join(workDir, "ffmpeg.tar.xz");
    const tarResult = Bun.spawnSync(["tar", "-cJf", archive, "-C", srcDir, "ffmpeg", "ffprobe"]);
    expect(tarResult.exitCode).toBe(0);

    const { server, url } = serveBytes(await Bun.file(archive).bytes());
    servers.push(server);

    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const sharedDir = join(workDir, "shared-ffmpeg");
    const pickedParent = join(workDir, "tools");

    // Seed legacy per-app binaries in userData/bin.
    writeFakeBinary(binDir, "ffmpeg", "ffmpeg version 7.0");
    writeFakeBinary(binDir, "ffprobe", "ffprobe version 7.0");
    writeFakeBinary(binDir, "yt-dlp", "2026.01.01");

    const layer = makeLayer(binDir, { userDataDir, ffmpegBinDir: sharedDir, ffmpegUrl: url });
    await withIsolatedPath(makePathWithTar(workDir), async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          yield* setup.setupFfmpeg({ targetDir: pickedParent });
          const status = yield* setup.getStatus;
          expect(status.ffmpeg).toBe(true);
          expect(status.ffmpegSource).toBe("custom");
          expect(status.ffmpegPath).toBe(join(pickedParent, "ffmpeg", "ffmpeg"));
          expect(status.ffprobePath).toBe(join(pickedParent, "ffmpeg", "ffprobe"));
          expect(status.ffmpegVersion).toBe("9.1");
          expect(status.ytDlp).toBe(true);
        }).pipe(Effect.provide(layer)),
      );
    });

    const saved = JSON.parse(readFileSync(join(userDataDir, "toolchain.json"), "utf8")) as {
      ffmpegPath: string;
      ffprobePath: string;
    };
    expect(saved.ffmpegPath).toBe(join(pickedParent, "ffmpeg", "ffmpeg"));
    expect(saved.ffprobePath).toBe(join(pickedParent, "ffmpeg", "ffprobe"));
    expect(existsSync(join(binDir, "ffmpeg"))).toBe(false);
    expect(existsSync(join(binDir, "ffprobe"))).toBe(false);
    expect(existsSync(join(binDir, "yt-dlp"))).toBe(true);
  });

  test("setupFfmpeg with targetDir already named ffmpeg reuses existing valid binaries without downloading", async () => {
    const workDir = makeTempDir();
    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const sharedDir = join(workDir, "shared-ffmpeg");
    const existingDir = join(workDir, "ffmpeg");
    writeFakeBinary(existingDir, "ffmpeg", "ffmpeg version 9.1");
    writeFakeBinary(existingDir, "ffprobe", "ffprobe version 9.1");

    const deadUrl = "http://127.0.0.1:1/should-not-download.tar.xz";
    const layer = makeLayer(binDir, { userDataDir, ffmpegBinDir: sharedDir, ffmpegUrl: deadUrl });
    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          yield* setup.setupFfmpeg({ targetDir: existingDir });
          const status = yield* setup.getStatus;
          expect(status.ffmpeg).toBe(true);
          expect(status.ffmpegSource).toBe("custom");
          expect(status.ffmpegPath).toBe(join(existingDir, "ffmpeg"));
          expect(status.ffprobePath).toBe(join(existingDir, "ffprobe"));
        }).pipe(Effect.provide(layer)),
      );
    });
  });

  test("useExistingFfmpeg validates sibling ffprobe, saves toolchain.json, and keeps config on transient absence", async () => {
    const workDir = makeTempDir();
    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const sharedDir = join(workDir, "shared-ffmpeg");
    const customDir = join(workDir, "existing-ffmpeg");
    const missingProbeDir = join(workDir, "missing-probe");

    const customFfmpeg = writeFakeBinary(customDir, "ffmpeg", "ffmpeg version 8.2.0");
    const customFfprobe = writeFakeBinary(customDir, "ffprobe", "ffprobe version 8.2.0");
    const lonelyFfmpeg = writeFakeBinary(missingProbeDir, "ffmpeg", "ffmpeg version 8.2.0");
    writeFakeBinary(sharedDir, "ffmpeg", "ffmpeg version 7.5.0");
    writeFakeBinary(sharedDir, "ffprobe", "ffprobe version 7.5.0");

    const layer = makeLayer(binDir, { userDataDir, ffmpegBinDir: sharedDir });
    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      const badExit = await Effect.runPromiseExit(
        BinarySetup.use((setup) => setup.useExistingFfmpeg(lonelyFfmpeg)).pipe(
          Effect.provide(layer),
        ),
      );
      expect(badExit._tag).toBe("Failure");

      const wrongTool = writeFakeBinary(customDir, "other", "ffprobe version 8.2.0");
      const wrongExit = await Effect.runPromiseExit(
        BinarySetup.use((setup) => setup.useExistingFfmpeg(wrongTool)).pipe(Effect.provide(layer)),
      );
      expect(wrongExit._tag).toBe("Failure");

      const fromProbe = await Effect.runPromise(
        BinarySetup.use((setup) => setup.useExistingFfmpeg(customFfprobe)).pipe(
          Effect.provide(layer),
        ),
      );
      expect(fromProbe.ffmpegPath).toBe(customFfmpeg);

      const status = await Effect.runPromise(
        BinarySetup.use((setup) => setup.useExistingFfmpeg(customFfmpeg)).pipe(
          Effect.provide(layer),
        ),
      );
      expect(status.ffmpeg).toBe(true);
      expect(status.ffmpegSource).toBe("custom");
      expect(status.ffmpegPath).toBe(customFfmpeg);
      expect(status.ffprobePath).toBe(customFfprobe);
      expect(status.ffmpegVersion).toBe("8.2.0");

      // Delete custom binaries and confirm toolchain.json is preserved while falling back to managed FFmpeg.
      rmSync(customDir, { recursive: true, force: true });
      const fallbackStatus = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(layer)),
      );
      expect(existsSync(join(userDataDir, "toolchain.json"))).toBe(true);
      expect(fallbackStatus.ffmpeg).toBe(true);
      expect(fallbackStatus.ffmpegSource).toBe("managed");
      expect(fallbackStatus.ffmpegPath).toBe(join(sharedDir, "ffmpeg"));
    });
  });

  test.each(["probe", "backup", "swap", "fresh swap"])(
    "a failed FFmpeg %s leaves the original tools intact",
    async (failure) => {
      const workDir = makeTempDir();
      const src = join(workDir, "src");
      const target = join(workDir, "tools");
      writeFakeBinary(src, "ffmpeg", "ffmpeg version 9.2");
      const probe = writeFakeBinary(
        src,
        "ffprobe",
        "ffprobe version 9.2",
        failure === "probe" ? 1 : 0,
      );
      if (failure.endsWith("swap")) {
        // Simulate the second staged file disappearing after a successful probe.
        writeFileSync(probe, '#!/bin/sh\nrm "$0"\necho "ffprobe version 9.2"\n');
      }
      mkdirSync(target);
      if (failure !== "fresh swap") writeFakeBinary(target, "ffmpeg", "ffmpeg version 8.0");
      if (failure === "backup") mkdirSync(join(target, "ffprobe"));
      else if (failure !== "fresh swap") writeFakeBinary(target, "ffprobe", "ffprobe version 8.0");
      const before = readdirSync(target).sort();
      const archive = join(workDir, "tools.tar");
      expect(Bun.spawnSync(["tar", "-cf", archive, "-C", src, "ffmpeg", "ffprobe"]).exitCode).toBe(
        0,
      );
      const { server, url } = serveBytes(await Bun.file(archive).bytes());
      servers.push(server);
      const layer = makeLayer(join(workDir, "bin"), { ffmpegBinDir: target, ffmpegUrl: url });
      const result = await Effect.runPromiseExit(
        BinarySetup.use((setup) => setup.setupFfmpeg({ forceDownload: true })).pipe(
          Effect.provide(layer),
        ),
      );
      expect(result._tag).toBe("Failure");
      expect(readdirSync(target).sort()).toEqual(before);
      if (failure !== "fresh swap") {
        expect(readFileSync(join(target, "ffmpeg"), "utf8")).toBe(fakeBinary("ffmpeg version 8.0"));
      }
    },
  );

  test("setupFfmpeg with forceDownload updates an existing ffmpeg directory and reports hdrTonemapFilter", async () => {
    const workDir = makeTempDir();
    const srcDir = join(workDir, "src");
    writeFileSync(
      join(mkdirSync(srcDir, { recursive: true }) ?? srcDir, "ffmpeg"),
      '#!/bin/sh\nif [ "$1" = "-filters" ] || [ "$2" = "-filters" ]; then echo \' zscale V->V\'; else echo \'ffmpeg version 9.2\'; fi\n',
    );
    chmodSync(join(srcDir, "ffmpeg"), 0o755);
    writeFakeBinary(srcDir, "ffprobe", "ffprobe version 9.2");
    const archive = join(workDir, "ffmpeg-92.tar.xz");
    expect(
      Bun.spawnSync(["tar", "-cJf", archive, "-C", srcDir, "ffmpeg", "ffprobe"]).exitCode,
    ).toBe(0);

    const { server, url } = serveBytes(await Bun.file(archive).bytes());
    servers.push(server);

    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const existingDir = join(workDir, "ffmpeg");
    writeFakeBinary(existingDir, "ffmpeg", "ffmpeg version 8.0");
    writeFakeBinary(existingDir, "ffprobe", "ffprobe version 8.0");
    writeFileSync(join(existingDir, "ffmpeg.bak"), "personal backup");
    writeFileSync(join(existingDir, "ffprobe.staging"), "unrelated");

    const layer = makeLayer(binDir, { userDataDir, ffmpegBinDir: existingDir, ffmpegUrl: url });
    await withIsolatedPath(makePathWithTar(workDir), async () => {
      const status = await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          yield* setup.setupFfmpeg({ targetDir: existingDir, forceDownload: true });
          return yield* setup.getStatus;
        }).pipe(Effect.provide(layer)),
      );
      expect(status.ffmpegVersion).toBe("9.2");
      expect(status.hdrTonemapFilter).toBe("zscale");
      expect(readFileSync(join(existingDir, "ffmpeg.bak"), "utf8")).toBe("personal backup");
      expect(readFileSync(join(existingDir, "ffprobe.staging"), "utf8")).toBe("unrelated");
    });
  });

  test("getStatus ignores non-executable yt-dlp files", async () => {
    const workDir = makeTempDir();
    const binDir = join(workDir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, "yt-dlp"), fakeBinary("yt-dlp"));
    chmodSync(join(binDir, "yt-dlp"), 0o644);

    const layer = makeLayer(binDir);
    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      const status = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(layer)),
      );
      expect(status.ytDlp).toBe(false);
    });
  });

  test("emits downloading progress followed by installing phase during setup", async () => {
    const binDir = join(makeTempDir(), "bin");
    const payload = new TextEncoder().encode(fakeBinary("yt-dlp"));
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(payload, {
          headers: { "content-length": String(payload.byteLength) },
        }),
    });
    servers.push(server);

    const layer = makeLayer(binDir, { ytDlpUrl: `http://localhost:${server.port}/yt-dlp` });
    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const setup = yield* BinarySetup;
        const collected: BinarySetupProgressPayload[] = [];

        const watcher = yield* setup.subscribeProgress.pipe(
          Stream.tap((e) => Effect.sync(() => collected.push(e))),
          Stream.takeUntil((e) => e.phase === "installing"),
          Stream.runDrain,
          Effect.forkChild,
        );

        yield* Effect.yieldNow;
        yield* setup.setupYtDlp;
        yield* Fiber.join(watcher);
        return collected;
      }).pipe(Effect.provide(layer)),
    );

    expect(events.some((e) => e.binary === "yt-dlp" && e.phase === "downloading")).toBe(true);
    const last = events[events.length - 1];
    expect(last?.binary).toBe("yt-dlp");
    expect(last?.phase).toBe("installing");
    expect(last?.downloadedBytes).toBe(payload.byteLength);
    expect(last?.totalBytes).toBe(payload.byteLength);
  });

  test("setupFfmpeg and setupYtDlp run concurrently", async () => {
    const workDir = makeTempDir();
    const srcDir = join(workDir, "src");
    writeFakeBinary(srcDir, "ffmpeg", "ffmpeg");
    writeFakeBinary(srcDir, "ffprobe", "ffprobe");
    const archive = join(workDir, "ffmpeg.tar.xz");
    const tarResult = Bun.spawnSync(["tar", "-cJf", archive, "-C", srcDir, "ffmpeg", "ffprobe"]);
    expect(tarResult.exitCode).toBe(0);

    const ffmpegBytes = await Bun.file(archive).bytes();
    const ytDlpBytes = new TextEncoder().encode(fakeBinary("yt-dlp"));

    const seen = new Set<string>();
    let releaseBoth!: () => void;
    const bothArrived = new Promise<void>((resolve) => {
      releaseBoth = resolve;
    });

    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const pathname = new URL(req.url).pathname;
        seen.add(pathname);
        if (seen.has("/ffmpeg") && seen.has("/yt-dlp")) {
          releaseBoth();
        }
        await Promise.race([
          bothArrived,
          Bun.sleep(2000).then(() => {
            throw new Error("Expected ffmpeg and yt-dlp downloads to start concurrently");
          }),
        ]);
        return pathname === "/ffmpeg" ? new Response(ffmpegBytes) : new Response(ytDlpBytes);
      },
    });
    servers.push(server);

    const binDir = join(workDir, "bin");
    const sharedDir = join(workDir, "shared-ffmpeg");
    const layer = makeLayer(binDir, {
      ffmpegBinDir: sharedDir,
      ffmpegUrl: `http://localhost:${server.port}/ffmpeg`,
      ytDlpUrl: `http://localhost:${server.port}/yt-dlp`,
    });

    await withIsolatedPath(makePathWithTar(workDir), async () => {
      const status = await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          yield* Effect.all([setup.setupFfmpeg(), setup.setupYtDlp], { concurrency: "unbounded" });
          return yield* setup.getStatus;
        }).pipe(Effect.provide(layer)),
      );

      expect(status).toMatchObject({ ffmpeg: true, ytDlp: true });
    });
  });

  test("parseSha256Sums parses checksum manifests and ignores comments", () => {
    const manifest = [
      "# comment",
      "A".repeat(64) + "  yt-dlp_linux",
      "b".repeat(64) + " *bin/ffmpeg-master-latest-linux64-gpl.tar.xz",
    ].join("\n");

    expect(parseSha256Sums(manifest, "yt-dlp_linux")).toBe("a".repeat(64));
    expect(parseSha256Sums(manifest, "ffmpeg-master-latest-linux64-gpl.tar.xz")).toBe(
      "b".repeat(64),
    );
    expect(parseSha256Sums(manifest, "missing")).toBeUndefined();
  });

  test("setupYtDlp verifies SHA-256 checksums and rejects mismatches", async () => {
    const payload = new TextEncoder().encode(fakeBinary("yt-dlp"));
    const goodDigest = new Bun.CryptoHasher("sha256").update(payload).digest("hex");
    const badDigest = "0".repeat(64);

    let activeDigest = goodDigest;
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const pathname = new URL(req.url).pathname;
        if (pathname === "/SHA2-256SUMS") {
          return new Response(activeDigest ? `${activeDigest}  yt-dlp\n` : "");
        }
        return new Response(payload);
      },
    });
    servers.push(server);

    const binDir = join(makeTempDir(), "bin");
    const goodLayer = BinarySetup.makeLayer({
      binDir,
      ytDlpUrl: `http://localhost:${server.port}/yt-dlp`,
      ytDlpChecksumUrl: `http://localhost:${server.port}/SHA2-256SUMS`,
    }).pipe(Layer.provide(NodeChildProcessSpawnerLayer));

    await Effect.runPromise(
      BinarySetup.use((setup) => setup.setupYtDlp).pipe(Effect.provide(goodLayer)),
    );
    expect(existsSync(join(binDir, "yt-dlp"))).toBe(true);

    activeDigest = badDigest;
    const badBinDir = join(makeTempDir(), "bad-bin");
    const badLayer = BinarySetup.makeLayer({
      binDir: badBinDir,
      ytDlpUrl: `http://localhost:${server.port}/yt-dlp`,
      ytDlpChecksumUrl: `http://localhost:${server.port}/SHA2-256SUMS`,
    }).pipe(Layer.provide(NodeChildProcessSpawnerLayer));

    const exit = await Effect.runPromiseExit(
      BinarySetup.use((setup) => setup.setupYtDlp).pipe(Effect.provide(badLayer)),
    );
    expect(exit._tag).toBe("Failure");
    expect(existsSync(join(badBinDir, "yt-dlp"))).toBe(false);
    activeDigest = "";
    const missing = await Effect.runPromiseExit(
      BinarySetup.use((setup) => setup.setupYtDlp).pipe(Effect.provide(badLayer)),
    );
    expect(missing._tag).toBe("Failure");
    expect(existsSync(join(badBinDir, "yt-dlp"))).toBe(false);
  });

  test("downloads use the working pair reported by setup until a broken custom tool recovers", async () => {
    const userDataDir = makeTempDir();
    const custom = makeTempDir();
    const shared = makeTempDir();
    const binDir = join(userDataDir, "bin");
    const ffmpegPath = writeFakeBinary(custom, "ffmpeg", "ffmpeg");
    const ffprobePath = writeFakeBinary(custom, "ffprobe", "ffprobe", 1);
    writeFileSync(join(userDataDir, "toolchain.json"), JSON.stringify({ ffmpegPath, ffprobePath }));
    writeFakeBinary(shared, "ffmpeg", "ffmpeg");
    writeFakeBinary(shared, "ffprobe", "ffprobe");
    writeFakeBinary(binDir, "yt-dlp", "yt-dlp");
    const resolver = BinaryResolver.makeLayerNoDeps({ userDataDir, ffmpegBinDir: shared });
    const layer = BinarySetup.makeLayer({
      binDir,
      userDataDir,
      ffmpegBinDir: shared,
      checkResolverFallback: true,
    }).pipe(Layer.provide(NodeChildProcessSpawnerLayer), Layer.provideMerge(resolver));
    await withIsolatedPath(join(userDataDir, "empty"), async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          const binaries = yield* BinaryResolver;
          for (const dir of [shared, custom]) {
            const status = yield* setup.getStatus;
            expect(status.ffmpegPath).toBe(join(dir, "ffmpeg"));
            expect(yield* binaries.paths).toMatchObject({
              ffmpeg: status.ffmpegPath,
              ffprobe: status.ffprobePath,
            });
            if (dir === shared) writeFakeBinary(custom, "ffprobe", "ffprobe");
          }
        }).pipe(Effect.provide(layer)),
      );
    });
  });

  test("getStatus also skips a broken pair in the bundled fallback directories", async () => {
    const workDir = makeTempDir();
    const userDataDir = join(workDir, "userData");
    const resourcesDir = join(workDir, "resources");
    const sharedDir = join(workDir, "empty-shared-ffmpeg");
    const broken = join(resourcesDir, "app.asar.unpacked", "bin");
    writeFakeBinary(broken, "ffmpeg", "ffmpeg");
    writeFakeBinary(broken, "ffprobe", "ffprobe", 1);
    const resBinDir = join(resourcesDir, "bin");
    writeFakeBinary(resBinDir, "ffmpeg", "ffmpeg");
    writeFakeBinary(resBinDir, "ffprobe", "ffprobe");
    writeFakeBinary(resBinDir, "yt-dlp", "yt-dlp");

    const resolverLayer = BinaryResolver.makeLayerNoDeps({
      userDataDir,
      resourcesDir,
      ffmpegBinDir: sharedDir,
    });
    const setupLayer = BinarySetup.makeLayer({
      binDir: join(userDataDir, "bin"),
      userDataDir,
      ffmpegBinDir: sharedDir,
      checkResolverFallback: true,
    }).pipe(Layer.provide(NodeChildProcessSpawnerLayer), Layer.provide(resolverLayer));

    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      const status = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(setupLayer)),
      );
      expect(status).toMatchObject({
        ffmpeg: true,
        ytDlp: true,
        ffmpegPath: join(resBinDir, "ffmpeg"),
      });
    });
  });

  test("marks outdated binaries and rejects outdated downloads when minVersions are set", async () => {
    const workDir = makeTempDir();
    const binDir = join(workDir, "bin");
    writeFakeBinary(binDir, "ffmpeg", "ffmpeg version 7.0.1");
    writeFakeBinary(binDir, "ffprobe", "ffprobe version 7.0.1");
    writeFakeBinary(binDir, "yt-dlp", "2025.01.01");

    const { server, url } = serveBytes(new TextEncoder().encode("#!/bin/sh\necho 2025.01.01\n"));
    servers.push(server);

    const layer = makeLayer(binDir, {
      ytDlpUrl: url,
      minVersions: {
        ytDlp: "2026.01.01",
        ffmpeg: { release: "7.1", gitDate: null },
      },
    });

    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      const status = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(layer)),
      );
      expect(status.ffmpeg).toBe(false);
      expect(status.ffmpegOutdated).toBe(true);
      expect(status.ytDlp).toBe(false);
      expect(status.ytDlpOutdated).toBe(true);
      expect(status.ffmpegMinVersion).toBe("7.1");
      expect(status.ytDlpMinVersion).toBe("2026.01.01");

      const version = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getFfmpegVersion).pipe(Effect.provide(layer)),
      );
      expect(version).toBe("7.0.1");

      const downloadExit = await Effect.runPromiseExit(
        BinarySetup.use((setup) => setup.setupYtDlp).pipe(Effect.provide(layer)),
      );
      expect(downloadExit._tag).toBe("Failure");
    });
  });

  test("removeDownloadedBinaries removes yt-dlp and never deletes shared or custom FFmpeg", async () => {
    const workDir = makeTempDir();
    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const sharedDir = join(workDir, "shared-ffmpeg");
    writeFakeBinary(sharedDir, "ffmpeg", "ffmpeg version 8.0.0");
    writeFakeBinary(sharedDir, "ffprobe", "ffprobe version 8.0.0");
    writeFakeBinary(binDir, "yt-dlp", "2026.01.01");
    writeFakeBinary(binDir, "ffmpeg", "ffmpeg version 7.0.0");
    writeFakeBinary(binDir, "ffprobe", "ffprobe version 7.0.0");

    await withIsolatedPath(join(workDir, "empty-path"), async () => {
      const resolverLayer = BinaryResolver.makeLayerNoDeps({
        userDataDir,
        ffmpegBinDir: sharedDir,
      });
      const layer = BinarySetup.makeLayer({
        binDir,
        userDataDir,
        ffmpegBinDir: sharedDir,
        checkResolverFallback: true,
      }).pipe(Layer.provide(NodeChildProcessSpawnerLayer), Layer.provide(resolverLayer));

      const before = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(layer)),
      );
      expect(before.ytDlpSource).toBe("managed");
      expect(before.ffmpegSource).toBe("managed");
      expect(before.managedBinariesSizeBytes).toBeGreaterThan(0);

      const after = await Effect.runPromise(
        BinarySetup.use((setup) => setup.removeDownloadedBinaries).pipe(Effect.provide(layer)),
      );
      expect(existsSync(binDir)).toBe(false);
      expect(existsSync(join(sharedDir, "ffmpeg"))).toBe(true);
      expect(existsSync(join(sharedDir, "ffprobe"))).toBe(true);
      expect(after.ytDlp).toBe(false);
      expect(after.ytDlpSource).toBeUndefined();
      expect(after.ffmpeg).toBe(true);
      expect(after.ffmpegSource).toBe("managed");
      expect(after.managedBinariesSizeBytes).toBe(0);
    });
  });

  test("retries transient HTTP 502 errors, skips retry on 404, and does not send GITHUB_TOKEN off github.com", async () => {
    const payload = new TextEncoder().encode(fakeBinary("yt-dlp"));
    let attempts502 = 0;
    let attempts404 = 0;
    const seenAuth: Array<string | null> = [];
    const seenUserAgent: Array<string | null> = [];

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const pathname = new URL(req.url).pathname;
        seenAuth.push(req.headers.get("authorization"));
        seenUserAgent.push(req.headers.get("user-agent"));
        if (pathname === "/flaky") {
          attempts502 += 1;
          if (attempts502 === 1) {
            return new Response("bad gateway", { status: 502 });
          }
          return new Response(payload);
        }
        attempts404 += 1;
        return new Response("not found", { status: 404 });
      },
    });
    servers.push(server);

    const prevToken = process.env["GITHUB_TOKEN"];
    process.env["GITHUB_TOKEN"] = "secret-test-token";
    try {
      const flakyBinDir = join(makeTempDir(), "flaky-bin");
      const flakyLayer = makeLayer(flakyBinDir, {
        ytDlpUrl: `http://localhost:${server.port}/flaky`,
      });
      await Effect.runPromise(
        BinarySetup.use((setup) => setup.setupYtDlp).pipe(Effect.provide(flakyLayer)),
      );
      expect(attempts502).toBe(2);
      expect(existsSync(join(flakyBinDir, "yt-dlp"))).toBe(true);

      const missingBinDir = join(makeTempDir(), "missing-bin");
      const missingLayer = makeLayer(missingBinDir, {
        ytDlpUrl: `http://localhost:${server.port}/missing`,
      });
      const exit = await Effect.runPromiseExit(
        BinarySetup.use((setup) => setup.setupYtDlp).pipe(Effect.provide(missingLayer)),
      );
      expect(exit._tag).toBe("Failure");
      expect(attempts404).toBe(1);

      expect(seenAuth.every((header) => header === null)).toBe(true);
      expect(seenUserAgent.every((header) => header === "grabbr")).toBe(true);
    } finally {
      if (prevToken === undefined) {
        delete process.env["GITHUB_TOKEN"];
      } else {
        process.env["GITHUB_TOKEN"] = prevToken;
      }
    }
  });

  test("emits granular FFmpeg install stage messages with single-pass checksum verification", async () => {
    const workDir = makeTempDir();
    const srcDir = join(workDir, "src");
    writeFakeBinary(srcDir, "ffmpeg", "ffmpeg");
    writeFakeBinary(srcDir, "ffprobe", "ffprobe");
    const archive = join(workDir, "ffmpeg.tar.xz");
    const tarResult = Bun.spawnSync(["tar", "-cJf", archive, "-C", srcDir, "ffmpeg", "ffprobe"]);
    expect(tarResult.exitCode).toBe(0);

    const ffmpegBytes = await Bun.file(archive).bytes();
    const digest = new Bun.CryptoHasher("sha256").update(ffmpegBytes).digest("hex");

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const pathname = new URL(req.url).pathname;
        if (pathname === "/checksums.sha256") {
          return new Response(`${digest}  ffmpeg.tar.xz\n`);
        }
        return new Response(ffmpegBytes, {
          headers: { "content-length": String(ffmpegBytes.byteLength) },
        });
      },
    });
    servers.push(server);

    const binDir = join(workDir, "bin");
    const sharedDir = join(workDir, "shared-ffmpeg");
    const layer = BinarySetup.makeLayer({
      binDir,
      ffmpegBinDir: sharedDir,
      ffmpegUrl: `http://localhost:${server.port}/ffmpeg.tar.xz`,
      ffmpegChecksumUrl: `http://localhost:${server.port}/checksums.sha256`,
    }).pipe(Layer.provide(NodeChildProcessSpawnerLayer));

    await withIsolatedPath(makePathWithTar(workDir), async () => {
      const messages = await Effect.runPromise(
        Effect.gen(function* () {
          const setup = yield* BinarySetup;
          const collected: string[] = [];

          const watcher = yield* setup.subscribeProgress.pipe(
            Stream.tap((event) =>
              Effect.sync(() => {
                if (event.binary === "ffmpeg" && event.phase === "installing" && event.message) {
                  collected.push(event.message);
                }
              }),
            ),
            Stream.runDrain,
            Effect.forkChild,
          );

          yield* Effect.yieldNow;
          yield* setup.setupFfmpeg();
          yield* Effect.yieldNow;
          yield* Fiber.interrupt(watcher);
          return collected;
        }).pipe(Effect.provide(layer)),
      );

      expect(messages).toContain("Verifying checksum…");
      expect(messages).toContain("Extracting archive…");
      expect(messages).toContain("Verifying ffmpeg and ffprobe…");
      expect(messages).toContain("Installing FFmpeg…");
    });
  });
});
