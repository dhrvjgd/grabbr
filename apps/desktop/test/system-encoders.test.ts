import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { Effect, Layer, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { BinaryNotFoundError } from "../src/main/errors.ts";
import { BinaryResolver } from "../src/main/services/BinaryResolver.ts";
import { NodeChildProcessSpawnerLayer } from "../src/main/services/NodeChildProcessSpawner.ts";
import {
  mapVendorIdsForPlatform,
  mapVendorIdsToEncoders,
  parseLinuxVendorIds,
  parseMacOsVendorIds,
  parseWindowsVendorIds,
  readLinuxSysfsVendorIds,
  SystemEncoders,
} from "../src/main/services/SystemEncoders.ts";

describe("SystemEncoders", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parses PCI vendor IDs across platforms and maps to encoders", () => {
    const linuxOut = [
      "00:02.0 0300: 8086:9a49 (rev 01)",
      "01:00.0 0301: 1002:73df (rev c1)",
      "01:00.1 0302: 10de:25a0 (rev a1)",
      "02:00.0 0200: 10ec:8168 (rev 15)",
    ].join("\n");
    expect(parseLinuxVendorIds(linuxOut)).toEqual([0x8086, 0x1002, 0x10de]);

    const linuxWithDomainOut = [
      "0000:00:02.0 0300: 8086:a7a8 (rev 04)",
      "0000:01:00.0 0300: 10de:25ac (rev a1)",
      "0000:01:00.1 0403: 10de:2291 (rev a1)",
    ].join("\n");
    expect(parseLinuxVendorIds(linuxWithDomainOut)).toEqual([0x8086, 0x10de]);

    const winOut =
      "PNPDeviceID\r\nPCI\\VEN_1002&DEV_73DF&SUBSYS_0000\r\nPCI\\ven_10de&DEV_25A0\r\n";
    expect(parseWindowsVendorIds(winOut)).toEqual([0x1002, 0x10de]);

    const macOut = JSON.stringify({
      SPDisplaysDataType: [{ spdisplays_vendor_id: "0x1002" }],
    });
    expect(parseMacOsVendorIds(macOut)).toEqual([0x1002]);

    expect(mapVendorIdsToEncoders([0x10de, 0x8086, 0x10de])).toEqual([
      FFmpegEncoderEnum.CPU,
      FFmpegEncoderEnum.NVIDIA,
      FFmpegEncoderEnum.INTEL,
    ]);
  });

  test("filters hardware encoders by platform compatibility", () => {
    expect(mapVendorIdsForPlatform([0x1002, 0x8086], "darwin")).toEqual([FFmpegEncoderEnum.CPU]);

    expect(
      mapVendorIdsForPlatform([0x1002, 0x10de, 0x8086], "linux", { hasLinuxAmfRuntime: false }),
    ).toEqual([FFmpegEncoderEnum.CPU, FFmpegEncoderEnum.NVIDIA, FFmpegEncoderEnum.INTEL]);

    expect(
      mapVendorIdsForPlatform([0x1002, 0x8086], "linux", {
        hasLinuxAmfRuntime: true,
        hasVaapiDevice: true,
      }),
    ).toEqual([
      FFmpegEncoderEnum.CPU,
      FFmpegEncoderEnum.AMD,
      FFmpegEncoderEnum.INTEL,
      FFmpegEncoderEnum.VAAPI,
    ]);

    expect(mapVendorIdsForPlatform([0x1002, 0x10de, 0x8086], "win32")).toEqual([
      FFmpegEncoderEnum.CPU,
      FFmpegEncoderEnum.AMD,
      FFmpegEncoderEnum.NVIDIA,
      FFmpegEncoderEnum.INTEL,
    ]);
  });

  if (process.platform !== "win32") {
    const makeProbeFixture = () => {
      const dir = mkdtempSync(join(tmpdir(), "grabbr-encoders-"));
      tempDirs.push(dir);
      const ffmpeg = join(dir, "ffmpeg");
      const ready = ffmpeg + ".ready";
      writeFileSync(
        ffmpeg,
        `#!/bin/sh
if [ "$2" = "-encoders" ]; then
  [ -f "$0.ready" ] || exit 1
  echo probe >> "$0.log"
  echo ' V....D libx264'
else
  echo ' .S. zscale V->V'
fi
`,
        { mode: 0o755 },
      );
      const resolver = Layer.succeed(BinaryResolver)({
        resolveBinary: () => Effect.succeed(ffmpeg),
        paths: Effect.die("Only the encoder executable is needed"),
      });
      const cachePath = join(dir, "cache.json");
      const layer = SystemEncoders.makeLayer({ driDir: dir, cachePath }).pipe(
        Layer.provide(resolver),
        Layer.provide(NodeChildProcessSpawnerLayer),
      );
      return { layer, ffmpeg, ready, cachePath };
    };

    test("a transient FFmpeg failure is reported and retried without changing the executable", async () => {
      const { layer, ffmpeg, ready } = makeProbeFixture();
      await Effect.runPromise(
        SystemEncoders.use((service) =>
          Effect.gen(function* () {
            const first = yield* service.detectWithStatus!;
            expect(first.error).toBeTruthy();
            writeFileSync(ready, "");
            const caps = yield* service.detectCapabilities!(ffmpeg);
            expect(caps.availableVideoCodecs).toEqual(["libx264"]);
            expect(caps.hasZscale).toBe(true);
          }),
        ).pipe(Effect.provide(layer)),
      );
    });

    test("an interrupted GPU check is retried instead of caching a CPU-only result", async () => {
      const { layer, ffmpeg, ready } = makeProbeFixture();
      const codec = process.platform === "darwin" ? "h264_videotoolbox" : "h264_nvenc";
      writeFileSync(
        ffmpeg,
        `#!/bin/sh
case "$2" in
  -encoders) echo ' V....D ${codec}' ;;
  -filters) echo ' .S. zscale V->V' ;;
  error) [ -f "$0.ready" ] || kill -TERM $$ ;;
esac
`,
      );
      await Effect.runPromise(
        SystemEncoders.use((service) =>
          Effect.gen(function* () {
            expect((yield* service.detectWithStatus!).error).toBeTruthy();
            writeFileSync(ready, "");
            expect((yield* service.detectCapabilities!(ffmpeg)).availableVideoCodecs).toContain(
              codec,
            );
          }),
        ).pipe(Effect.provide(layer)),
      );
    });

    test("overlapping capability checks share the FFmpeg process and reuse a good disk result", async () => {
      const { layer, ffmpeg, ready, cachePath } = makeProbeFixture();
      writeFileSync(ready, "");
      const check = SystemEncoders.use((service) => service.detectCapabilities!(ffmpeg));
      await Effect.runPromise(
        Effect.all([check, check, check], { concurrency: "unbounded" }).pipe(Effect.provide(layer)),
      );
      expect(readFileSync(ffmpeg + ".log", "utf8")).toBe("probe\n");
      rmSync(ready);
      const cached = await Effect.runPromise(check.pipe(Effect.provide(layer)));
      expect(cached.availableVideoCodecs).toEqual(["libx264"]);

      const invalid = { ...JSON.parse(readFileSync(cachePath, "utf8")), encoders: "bad" };
      writeFileSync(cachePath, JSON.stringify(invalid));
      writeFileSync(ready, "");
      const fresh = await Effect.runPromise(check.pipe(Effect.provide(layer)));
      expect(fresh.encoders).toEqual([FFmpegEncoderEnum.CPU]);
      expect(readFileSync(ffmpeg + ".log", "utf8")).toBe("probe\nprobe\n");
    });

    // Windows does not allow colons in PCI device directory names.
    test("reads display controller vendors from Linux sysfs layout", () => {
      const sysfsDir = mkdtempSync(join(tmpdir(), "grabbr-sysfs-"));
      tempDirs.push(sysfsDir);

      const gpuDir = join(sysfsDir, "0000:01:00.0");
      mkdirSync(gpuDir);
      writeFileSync(join(gpuDir, "class"), "0x030000\n");
      writeFileSync(join(gpuDir, "vendor"), "0x10de\n");

      const nicDir = join(sysfsDir, "0000:02:00.0");
      mkdirSync(nicDir);
      writeFileSync(join(nicDir, "class"), "0x020000\n");
      writeFileSync(join(nicDir, "vendor"), "0x10ec\n");

      expect(readLinuxSysfsVendorIds(sysfsDir)).toEqual([0x10de]);
    });
  }

  test("a missing FFmpeg installation cannot rule out a saved GPU", async () => {
    const resolver = Layer.succeed(BinaryResolver)({
      resolveBinary: (binary) =>
        Effect.fail(new BinaryNotFoundError({ binary, searchedPaths: [] })),
      paths: Effect.die("No working installation"),
    });
    const result = await Effect.runPromise(
      SystemEncoders.use((service) => service.detectWithStatus!).pipe(
        Effect.provide(SystemEncoders.layer),
        Effect.provide(resolver),
        Effect.provide(NodeChildProcessSpawnerLayer),
      ),
    );
    expect(result.error).toContain("FFmpeg");
    expect(result.encoders).toEqual([FFmpegEncoderEnum.CPU]);
  });

  test("falls back gracefully to CPU when spawner fails", async () => {
    const failingSpawner = Layer.succeed(ChildProcessSpawner.ChildProcessSpawner)(
      ChildProcessSpawner.make(() =>
        Effect.succeed(
          ChildProcessSpawner.makeHandle({
            pid: ChildProcessSpawner.ProcessId(1),
            exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(1)),
            exitStatus: Effect.succeed({
              _tag: "Exited",
              code: ChildProcessSpawner.ExitCode(1),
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
          }),
        ),
      ),
    );

    const emptySysfs = mkdtempSync(join(tmpdir(), "grabbr-empty-sysfs-"));
    const emptyDri = mkdtempSync(join(tmpdir(), "grabbr-empty-dri-"));
    tempDirs.push(emptySysfs, emptyDri);
    const isolatedLayer = SystemEncoders.makeLayer({ sysfsDir: emptySysfs, driDir: emptyDri }).pipe(
      Layer.provide(failingSpawner),
    );

    const result = await Effect.runPromise(
      SystemEncoders.use(
        (svc) => svc.detectWithStatus ?? Effect.succeed({ encoders: [FFmpegEncoderEnum.CPU] }),
      ).pipe(Effect.provide(isolatedLayer)),
    );

    expect(result.encoders).toEqual([FFmpegEncoderEnum.CPU]);
    // macOS skips vendor probing because VideoToolbox is probed via ffmpeg capabilities instead.
    if (process.platform !== "darwin") {
      expect(result.error).toBeTruthy();
    }

    const encoders = await Effect.runPromise(
      SystemEncoders.use((svc) => svc.detectSupportedEncoders).pipe(Effect.provide(isolatedLayer)),
    );

    expect(encoders).toEqual([FFmpegEncoderEnum.CPU]);
  });
});
