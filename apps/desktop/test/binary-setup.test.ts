import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
import { Effect, Fiber, Layer, Stream } from "effect";

import { BinaryResolver } from "../src/main/services/BinaryResolver.ts";
import { BinarySetup, parseSha256Sums } from "../src/main/services/BinarySetup.ts";
import { NodeChildProcessSpawnerLayer } from "../src/main/services/NodeChildProcessSpawner.ts";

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
    ytDlpUrl?: string;
    ffmpegUrl?: string;
    minVersions?: {
      readonly ytDlp: string | null;
      readonly ffmpeg: { readonly release: string | null; readonly gitDate: string | null };
    };
  } = {},
) =>
  BinarySetup.makeLayer({ binDir, ...options }).pipe(Layer.provide(NodeChildProcessSpawnerLayer));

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

  afterEach(() => {
    for (const server of servers.splice(0)) {
      server.stop(true);
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reports both binaries missing in an empty directory", async () => {
    const binDir = join(makeTempDir(), "bin");
    const layer = makeLayer(binDir);

    const status = await Effect.runPromise(
      Effect.gen(function* () {
        const setup = yield* BinarySetup;
        return yield* setup.getStatus;
      }).pipe(Effect.provide(layer)),
    );

    expect(status).toMatchObject({ ffmpeg: false, ytDlp: false });
  });

  test("detects working binaries and rejects broken ones", async () => {
    const binDir = join(makeTempDir(), "bin");
    writeFakeBinary(binDir, "ffmpeg", "ffmpeg");
    writeFakeBinary(binDir, "ffprobe", "ffprobe");
    writeFakeBinary(binDir, "yt-dlp", "yt-dlp");

    const layer = makeLayer(binDir);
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

  test("setupYtDlp downloads, installs and verifies yt-dlp", async () => {
    const binDir = join(makeTempDir(), "bin");
    const { server, url } = serveBytes(new TextEncoder().encode(fakeBinary("yt-dlp")));
    servers.push(server);

    const layer = makeLayer(binDir, { ytDlpUrl: url });
    await Effect.runPromise(
      Effect.gen(function* () {
        const setup = yield* BinarySetup;
        yield* setup.setupYtDlp;
        const status = yield* setup.getStatus;
        expect(status.ytDlp).toBe(true);
        expect(status.ffmpeg).toBe(false);
      }).pipe(Effect.provide(layer)),
    );

    expect(existsSync(join(binDir, "yt-dlp"))).toBe(true);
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

    const binDir = join(workDir, "bin");
    const layer = makeLayer(binDir, { ffmpegUrl: url });
    await Effect.runPromise(
      Effect.gen(function* () {
        const setup = yield* BinarySetup;
        yield* setup.setupFfmpeg;
        const status = yield* setup.getStatus;
        expect(status.ffmpeg).toBe(true);
        expect(status.ytDlp).toBe(false);
      }).pipe(Effect.provide(layer)),
    );

    expect(existsSync(join(binDir, "ffmpeg"))).toBe(true);
    expect(existsSync(join(binDir, "ffprobe"))).toBe(true);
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
    const layer = makeLayer(binDir, {
      ffmpegUrl: `http://localhost:${server.port}/ffmpeg`,
      ytDlpUrl: `http://localhost:${server.port}/yt-dlp`,
    });

    const status = await Effect.runPromise(
      Effect.gen(function* () {
        const setup = yield* BinarySetup;
        yield* Effect.all([setup.setupFfmpeg, setup.setupYtDlp], { concurrency: "unbounded" });
        return yield* setup.getStatus;
      }).pipe(Effect.provide(layer)),
    );

    expect(status).toMatchObject({ ffmpeg: true, ytDlp: true });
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
          return new Response(`${activeDigest}  yt-dlp\n`);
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
  });

  test("getStatus uses BinaryResolver fallback when checkResolverFallback is enabled", async () => {
    const workDir = makeTempDir();
    const userDataDir = join(workDir, "userData");
    const resourcesDir = join(workDir, "resources");
    const resBinDir = join(resourcesDir, "app.asar.unpacked", "bin");
    writeFakeBinary(resBinDir, "ffmpeg", "ffmpeg");
    writeFakeBinary(resBinDir, "ffprobe", "ffprobe");
    writeFakeBinary(resBinDir, "yt-dlp", "yt-dlp");

    const resolverLayer = BinaryResolver.makeLayerNoDeps({ userDataDir, resourcesDir });
    const setupLayer = BinarySetup.makeLayer({
      binDir: join(userDataDir, "bin"),
      checkResolverFallback: true,
    }).pipe(Layer.provide(NodeChildProcessSpawnerLayer), Layer.provide(resolverLayer));

    const status = await Effect.runPromise(
      BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(setupLayer)),
    );
    expect(status).toMatchObject({ ffmpeg: true, ytDlp: true });
  });

  test("marks outdated binaries and rejects outdated downloads when minVersions are set", async () => {
    const binDir = join(makeTempDir(), "bin");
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

  test("reports system vs managed FFmpeg source and switches back to system", async () => {
    const workDir = makeTempDir();
    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const systemBinDir = join(workDir, "sysbin");
    writeFakeBinary(systemBinDir, "ffmpeg", "ffmpeg version 7.1.0");
    writeFakeBinary(systemBinDir, "ffprobe", "ffprobe version 7.1.0");

    const originalPath = process.env["PATH"];
    process.env["PATH"] = systemBinDir;
    try {
      const resolverLayer = BinaryResolver.makeLayerNoDeps({ userDataDir });
      const layer = BinarySetup.makeLayer({
        binDir,
        checkResolverFallback: true,
      }).pipe(Layer.provide(NodeChildProcessSpawnerLayer), Layer.provide(resolverLayer));

      const initialStatus = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(layer)),
      );
      expect(initialStatus.ffmpeg).toBe(true);
      expect(initialStatus.ffmpegSource).toBe("system");
      expect(initialStatus.systemFfmpegAvailable).toBe(true);

      writeFakeBinary(binDir, "ffmpeg", "ffmpeg version 8.0.0");
      writeFakeBinary(binDir, "ffprobe", "ffprobe version 8.0.0");

      const managedStatus = await Effect.runPromise(
        BinarySetup.use((setup) => setup.getStatus).pipe(Effect.provide(layer)),
      );
      expect(managedStatus.ffmpegSource).toBe("managed");
      expect(managedStatus.ffmpegVersion).toBe("8.0.0");
      expect(managedStatus.systemFfmpegAvailable).toBe(true);

      const revertedStatus = await Effect.runPromise(
        BinarySetup.use((setup) => setup.removeManagedFfmpeg).pipe(Effect.provide(layer)),
      );
      expect(existsSync(join(binDir, "ffmpeg"))).toBe(false);
      expect(existsSync(join(binDir, "ffprobe"))).toBe(false);
      expect(revertedStatus.ffmpegSource).toBe("system");
      expect(revertedStatus.ffmpegVersion).toBe("7.1.0");
    } finally {
      process.env["PATH"] = originalPath;
    }
  });

  test("refuses to remove managed FFmpeg when no system FFmpeg is on PATH", async () => {
    const workDir = makeTempDir();
    const binDir = join(workDir, "bin");
    writeFakeBinary(binDir, "ffmpeg", "ffmpeg version 8.0.0");
    writeFakeBinary(binDir, "ffprobe", "ffprobe version 8.0.0");

    const originalPath = process.env["PATH"];
    process.env["PATH"] = join(workDir, "empty-path");
    try {
      const layer = makeLayer(binDir);
      const exit = await Effect.runPromiseExit(
        BinarySetup.use((setup) => setup.removeManagedFfmpeg).pipe(Effect.provide(layer)),
      );
      expect(exit._tag).toBe("Failure");
      expect(existsSync(join(binDir, "ffmpeg"))).toBe(true);
      expect(existsSync(join(binDir, "ffprobe"))).toBe(true);
    } finally {
      process.env["PATH"] = originalPath;
    }
  });

  test("removeDownloadedBinaries deletes managed tools and reports updated status", async () => {
    const workDir = makeTempDir();
    const userDataDir = join(workDir, "userData");
    const binDir = join(userDataDir, "bin");
    const systemBinDir = join(workDir, "sysbin");
    writeFakeBinary(binDir, "ffmpeg", "ffmpeg version 8.0.0");
    writeFakeBinary(binDir, "ffprobe", "ffprobe version 8.0.0");
    writeFakeBinary(binDir, "yt-dlp", "2026.01.01");
    writeFakeBinary(systemBinDir, "ffmpeg", "ffmpeg version 7.1.0");
    writeFakeBinary(systemBinDir, "ffprobe", "ffprobe version 7.1.0");

    const originalPath = process.env["PATH"];
    process.env["PATH"] = systemBinDir;
    try {
      const resolverLayer = BinaryResolver.makeLayerNoDeps({ userDataDir });
      const layer = BinarySetup.makeLayer({
        binDir,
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
      expect(existsSync(join(systemBinDir, "ffmpeg"))).toBe(true);
      expect(after.ytDlp).toBe(false);
      expect(after.ytDlpSource).toBeUndefined();
      expect(after.ffmpeg).toBe(true);
      expect(after.ffmpegSource).toBe("system");
      expect(after.managedBinariesSizeBytes).toBe(0);
    } finally {
      process.env["PATH"] = originalPath;
    }
  });
});
