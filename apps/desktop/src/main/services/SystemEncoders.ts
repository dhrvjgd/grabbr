import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { Context, Effect, Layer, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { findExecutable } from "../lib/which.ts";

const VENDOR_MAP: Record<number, FFmpegEncoderEnum> = {
  0x10de: FFmpegEncoderEnum.NVIDIA,
  0x1002: FFmpegEncoderEnum.AMD,
  0x8086: FFmpegEncoderEnum.INTEL,
};

const LINUX_AMF_RUNTIME_PATHS = [
  "/usr/lib/libamfrt64.so.1",
  "/usr/lib64/libamfrt64.so.1",
  "/usr/lib/x86_64-linux-gnu/libamfrt64.so.1",
  "/opt/amdgpu-pro/lib/x86_64-linux-gnu/libamfrt64.so.1",
] as const;

export const hasLinuxAmfRuntime = (
  paths: ReadonlyArray<string> = LINUX_AMF_RUNTIME_PATHS,
): boolean => paths.some((candidate) => existsSync(candidate));

export const readLinuxSysfsVendorIds = (
  sysfsDir = "/sys/bus/pci/devices",
): ReadonlyArray<number> => {
  try {
    const entries = readdirSync(sysfsDir, { withFileTypes: true });
    const vendors: number[] = [];
    for (const entry of entries) {
      const devDir = join(sysfsDir, entry.name);
      try {
        const classRaw = readFileSync(join(devDir, "class"), "utf8").trim().toLowerCase();
        // PCI class 0x03xxxx corresponds to Display controllers (VGA, 3D, Display).
        if (!classRaw.startsWith("0x03")) continue;
        const vendorRaw = readFileSync(join(devDir, "vendor"), "utf8").trim();
        const vendorId = parseInt(vendorRaw, 16);
        if (!Number.isNaN(vendorId)) {
          vendors.push(vendorId);
        }
      } catch {
        // Ignore unreadable sysfs nodes.
      }
    }
    return vendors;
  } catch {
    return [];
  }
};

export const parseLinuxVendorIds = (output: string): ReadonlyArray<number> =>
  output
    .split("\n")
    .map((line) => line.match(/\b03(?:00|02|80):\s*([0-9A-Fa-f]{4}):/)?.[1] ?? "")
    .map((hex) => parseInt(hex, 16))
    .filter((id) => !Number.isNaN(id));

export const parseWindowsVendorIds = (output: string): ReadonlyArray<number> =>
  output
    .split("\n")
    .map((line) => parseInt(line.match(/VEN_([0-9A-Fa-f]{4})/)?.[1] ?? "", 16))
    .filter((id) => !Number.isNaN(id));

export const parseMacOsVendorIds = (output: string): ReadonlyArray<number> => {
  try {
    const parsed = JSON.parse(output) as {
      SPDisplaysDataType?: ReadonlyArray<{ spdisplays_vendor_id?: string }>;
    };
    const displays = parsed?.SPDisplaysDataType ?? [];
    return displays
      .map((display) => parseInt(display.spdisplays_vendor_id ?? "", 16))
      .filter((id) => !Number.isNaN(id));
  } catch {
    return [];
  }
};

export const mapVendorIdsToEncoders = (
  vendorIds: ReadonlyArray<number>,
): ReadonlyArray<FFmpegEncoderEnum> => {
  const encoders: FFmpegEncoderEnum[] = [FFmpegEncoderEnum.CPU];
  for (const id of vendorIds) {
    const encoder = VENDOR_MAP[id];
    if (encoder && !encoders.includes(encoder)) {
      encoders.push(encoder);
    }
  }
  return encoders;
};

export const mapVendorIdsForPlatform = (
  vendorIds: ReadonlyArray<number>,
  platform: NodeJS.Platform = process.platform,
  options?: { readonly hasLinuxAmfRuntime?: boolean },
): ReadonlyArray<FFmpegEncoderEnum> => {
  // macOS FFmpeg builds do not support NVENC, AMF, or QSV.
  if (platform === "darwin") {
    return [FFmpegEncoderEnum.CPU];
  }

  const mapped = mapVendorIdsToEncoders(vendorIds);
  if (platform === "linux" && !options?.hasLinuxAmfRuntime) {
    // Standard Linux Mesa drivers do not ship the proprietary AMD AMF runtime (`libamfrt64.so.1`).
    return mapped.filter((encoder) => encoder !== FFmpegEncoderEnum.AMD);
  }
  return mapped;
};

export type EncoderDetectionResult = {
  readonly encoders: ReadonlyArray<FFmpegEncoderEnum>;
  readonly error?: string;
};

export class SystemEncoders extends Context.Service<
  SystemEncoders,
  {
    readonly detectSupportedEncoders: Effect.Effect<ReadonlyArray<FFmpegEncoderEnum>>;
    readonly detectWithStatus?: Effect.Effect<EncoderDetectionResult>;
  }
>()("grabbr/desktop/SystemEncoders") {
  static readonly layer = Layer.effect(
    SystemEncoders,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const runOutput = (cmd: ChildProcess.Command) =>
        Effect.scoped(
          Effect.gen(function* () {
            const handle = yield* spawner.spawn(cmd);
            const [stdout, stderr, exitCode] = yield* Effect.all(
              [
                handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
                handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
                handle.exitCode,
              ],
              { concurrency: "unbounded" },
            );
            if (exitCode !== ChildProcessSpawner.ExitCode(0)) {
              return yield* Effect.fail(new Error(stderr.trim() || `Exited with code ${exitCode}`));
            }
            return stdout;
          }),
        );

      const getVendorIds = Effect.gen(function* () {
        switch (process.platform) {
          case "linux": {
            if (!findExecutable("lspci")) {
              return readLinuxSysfsVendorIds();
            }
            const output = yield* runOutput(ChildProcess.make("lspci", ["-n"]));
            return parseLinuxVendorIds(output);
          }
          case "win32": {
            const powershell = () =>
              runOutput(
                ChildProcess.make(
                  "powershell",
                  [
                    "-NoProfile",
                    "-Command",
                    "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty PNPDeviceID",
                  ],
                  { windowsHide: true },
                ),
              );
            const output = findExecutable("wmic")
              ? yield* runOutput(
                  ChildProcess.make(
                    "wmic",
                    ["path", "win32_videocontroller", "get", "PNPDeviceID"],
                    {
                      windowsHide: true,
                    },
                  ),
                ).pipe(Effect.catch(powershell))
              : yield* powershell();
            return parseWindowsVendorIds(output);
          }
          case "darwin": {
            const output = yield* runOutput(
              ChildProcess.make("system_profiler", ["SPDisplaysDataType", "-json"]),
            );
            return parseMacOsVendorIds(output);
          }
          default:
            return [];
        }
      });

      const detectWithStatus: Effect.Effect<EncoderDetectionResult> = getVendorIds.pipe(
        Effect.map((vendorIds) => ({
          encoders: mapVendorIdsForPlatform(vendorIds, process.platform, {
            hasLinuxAmfRuntime: process.platform === "linux" ? hasLinuxAmfRuntime() : undefined,
          }),
        })),
        Effect.timeoutOrElse({
          duration: "6 seconds",
          orElse: () =>
            Effect.succeed<EncoderDetectionResult>({
              encoders: [FFmpegEncoderEnum.CPU],
              error: "GPU detection timed out",
            }),
        }),
        Effect.catch((cause) =>
          Effect.succeed<EncoderDetectionResult>({
            encoders: [FFmpegEncoderEnum.CPU],
            error:
              cause instanceof Error && cause.message
                ? `GPU detection failed: ${cause.message}`
                : "GPU detection failed",
          }),
        ),
      );

      const detectSupportedEncoders = detectWithStatus.pipe(Effect.map((res) => res.encoders));

      return SystemEncoders.of({ detectSupportedEncoders, detectWithStatus });
    }),
  );
}
