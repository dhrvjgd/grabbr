import { describe, expect, test } from "bun:test";

import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { Effect, Layer, Sink, Stream } from "effect";
import { ChildProcessSpawner } from "effect/process";

import {
  mapVendorIdsToEncoders,
  parseLinuxVendorIds,
  parseMacOsVendorIds,
  parseWindowsVendorIds,
  SystemEncoders,
} from "../src/services/SystemEncoders.ts";

describe("SystemEncoders", () => {
  test("parses PCI vendor IDs across platforms and maps to encoders", () => {
    const linuxOut = [
      "00:02.0 0300: 8086:9a49 (rev 01)",
      "01:00.0 0302: 10de:25a0 (rev a1)",
      "02:00.0 0200: 10ec:8168 (rev 15)",
    ].join("\n");
    expect(parseLinuxVendorIds(linuxOut)).toEqual([0x8086, 0x10de]);

    const linuxWithDomainOut = [
      "0000:00:02.0 0300: 8086:a7a8 (rev 04)",
      "0000:01:00.0 0300: 10de:25ac (rev a1)",
      "0000:01:00.1 0403: 10de:2291 (rev a1)",
    ].join("\n");
    expect(parseLinuxVendorIds(linuxWithDomainOut)).toEqual([0x8086, 0x10de]);

    const winOut = "PNPDeviceID\r\nPCI\\VEN_1002&DEV_73DF&SUBSYS_0000\r\n";
    expect(parseWindowsVendorIds(winOut)).toEqual([0x1002]);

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

    const result = await Effect.runPromise(
      SystemEncoders.use(
        (svc) => svc.detectWithStatus ?? Effect.succeed({ encoders: [FFmpegEncoderEnum.CPU] }),
      ).pipe(Effect.provide(SystemEncoders.layer.pipe(Layer.provide(failingSpawner)))),
    );

    expect(result.encoders).toEqual([FFmpegEncoderEnum.CPU]);
    expect(result.error).toBeTruthy();

    const encoders = await Effect.runPromise(
      SystemEncoders.use((svc) => svc.detectSupportedEncoders).pipe(
        Effect.provide(SystemEncoders.layer.pipe(Layer.provide(failingSpawner))),
      ),
    );

    expect(encoders).toEqual([FFmpegEncoderEnum.CPU]);
  });
});
