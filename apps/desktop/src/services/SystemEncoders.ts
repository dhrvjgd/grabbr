import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { Context, Effect, Layer, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const VENDOR_MAP: Record<number, FFmpegEncoderEnum> = {
  0x10de: FFmpegEncoderEnum.NVIDIA,
  0x1002: FFmpegEncoderEnum.AMD,
  0x8086: FFmpegEncoderEnum.INTEL,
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
            const output = yield* runOutput(ChildProcess.make("lspci", ["-n"]));
            return parseLinuxVendorIds(output);
          }
          case "win32": {
            const output = yield* runOutput(
              ChildProcess.make("wmic", ["path", "win32_videocontroller", "get", "PNPDeviceID"]),
            ).pipe(
              Effect.catch(() =>
                runOutput(
                  ChildProcess.make("powershell", [
                    "-NoProfile",
                    "-Command",
                    "Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty PNPDeviceID",
                  ]),
                ),
              ),
            );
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
        Effect.map((vendorIds) => ({ encoders: mapVendorIdsToEncoders(vendorIds) })),
        Effect.timeoutOrElse({
          duration: "3 seconds",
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
