import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
import { Effect, Fiber, Layer, Path, Stream } from "effect";

import { BinarySetup } from "../src/services/BinarySetup.ts";
import { BunChildProcessSpawnerLayer } from "../src/services/BunChildProcessSpawner.ts";

const fakeBinary = (label: string, exitCode = 0) =>
  `#!/bin/sh\necho "${label} 1.0.0"\nexit ${exitCode}\n`;

const writeFakeBinary = (dir: string, name: string, label: string, exitCode = 0) => {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, fakeBinary(label, exitCode));
  chmodSync(file, 0o755);
  return file;
};

const makeLayer = (binDir: string, urls: { ytDlpUrl?: string; ffmpegUrl?: string } = {}) =>
  BinarySetup.makeLayer({ binDir, ...urls }).pipe(
    Layer.provide(BunChildProcessSpawnerLayer),
    Layer.provide(Path.layer),
  );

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

    expect(status).toEqual({ ffmpeg: false, ytDlp: false });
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
    expect(status).toEqual({ ffmpeg: true, ytDlp: true });

    writeFakeBinary(binDir, "yt-dlp", "yt-dlp", 1);
    const brokenStatus = await Effect.runPromise(
      Effect.gen(function* () {
        const setup = yield* BinarySetup;
        return yield* setup.getStatus;
      }).pipe(Effect.provide(layer)),
    );
    expect(brokenStatus).toEqual({ ffmpeg: true, ytDlp: false });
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

    expect(status).toEqual({ ffmpeg: true, ytDlp: true });
  });
});
