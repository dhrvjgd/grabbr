import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

import { FFmpegEncoderEnum, FFmpegEncoderSchema } from "@grabbr/shared/ffmpeg";
import { Cache, Context, type Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { findExecutable } from "../lib/which.ts";
import { BinaryResolver } from "./BinaryResolver.ts";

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
    .map((line) => line.match(/\b03(?:00|01|02|80):\s*([0-9A-Fa-f]{4}):/)?.[1] ?? "")
    .map((hex) => parseInt(hex, 16))
    .filter((id) => !Number.isNaN(id));

export const parseWindowsVendorIds = (output: string): ReadonlyArray<number> =>
  output
    .split("\n")
    .map((line) => parseInt(line.match(/VEN_([0-9A-Fa-f]{4})/i)?.[1] ?? "", 16))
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
  options?: { readonly hasLinuxAmfRuntime?: boolean; readonly hasVaapiDevice?: boolean },
): ReadonlyArray<FFmpegEncoderEnum> => {
  if (platform === "darwin") {
    return [FFmpegEncoderEnum.CPU];
  }

  let mapped = [...mapVendorIdsToEncoders(vendorIds)];
  if (platform === "linux" && !options?.hasLinuxAmfRuntime) {
    mapped = mapped.filter((encoder) => encoder !== FFmpegEncoderEnum.AMD);
  }
  if (
    platform === "linux" &&
    options?.hasVaapiDevice &&
    !mapped.includes(FFmpegEncoderEnum.VAAPI)
  ) {
    mapped.push(FFmpegEncoderEnum.VAAPI);
  }
  return mapped;
};

export interface EncoderDetectionResult {
  readonly encoders: ReadonlyArray<FFmpegEncoderEnum>;
  readonly error?: string;
}

export interface FfmpegCapabilities {
  readonly encoders: ReadonlyArray<FFmpegEncoderEnum>;
  readonly availableVideoCodecs: ReadonlyArray<string>;
  readonly hasZscale: boolean;
  readonly vaapiDevice?: string;
}

// Older cache entries may describe a failed probe as a successful CPU-only result.
const DiskCapabilitiesCache = Schema.Struct({
  version: Schema.Literal(1),
  ffmpegPath: Schema.String,
  ffmpegMtimeMs: Schema.Number,
  ffmpegSize: Schema.Number,
  renderNodes: Schema.Array(Schema.String),
  encoders: Schema.Array(FFmpegEncoderSchema),
  availableVideoCodecs: Schema.Array(Schema.String),
  hasZscale: Schema.Boolean,
  vaapiDevice: Schema.optional(Schema.String),
});
const isCapabilitiesCache = Schema.is(DiskCapabilitiesCache);

const resolveCachePath = (): string => {
  if (process.platform === "win32") {
    const localAppData = process.env["LOCALAPPDATA"] || join(homedir(), "AppData", "Local");
    return join(localAppData, "grabbr", "Cache", "ffmpeg-probe.json");
  }
  if (process.platform === "darwin") {
    return join(homedir(), "Library", "Caches", "grabbr", "ffmpeg-probe.json");
  }
  return join(
    process.env["XDG_CACHE_HOME"] || join(homedir(), ".cache"),
    "grabbr",
    "ffmpeg-probe.json",
  );
};

const findVaapiRenderNodes = (driDir = "/dev/dri"): string[] => {
  if (process.platform !== "linux") return [];
  try {
    return readdirSync(driDir)
      .filter((name) => name.startsWith("renderD"))
      .sort()
      .map((name) => join(driDir, name));
  } catch {
    return [];
  }
};

export class SystemEncoders extends Context.Service<
  SystemEncoders,
  {
    readonly detectSupportedEncoders: Effect.Effect<ReadonlyArray<FFmpegEncoderEnum>>;
    readonly detectWithStatus?: Effect.Effect<EncoderDetectionResult>;
    readonly detectCapabilities?: (ffmpegPath: string) => Effect.Effect<FfmpegCapabilities, Error>;
  }
>()("grabbr/desktop/SystemEncoders") {
  static makeLayer(options?: {
    readonly sysfsDir?: string;
    readonly driDir?: string;
    readonly cachePath?: string;
  }) {
    const sysfsDir = options?.sysfsDir ?? "/sys/bus/pci/devices";
    const driDir = options?.driDir ?? "/dev/dri";
    return Layer.effect(
      SystemEncoders,
      Effect.gen(function* () {
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const maybeResolver = yield* Effect.serviceOption(BinaryResolver);

        const runCommand = (cmd: ChildProcess.Command, timeout: Duration.Input = "6 seconds") =>
          Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* spawner.spawn(cmd);
              const [stdout, stderr, status] = yield* Effect.all(
                [
                  handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
                  handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
                  handle.exitStatus,
                ],
                { concurrency: "unbounded" },
              );
              if (status._tag === "Signaled") {
                return yield* Effect.fail(new Error(`Command interrupted by ${status.signal}`));
              }
              return { stdout, stderr, code: status.code };
            }),
          ).pipe(
            Effect.timeoutOrElse({
              duration: timeout,
              orElse: () => Effect.fail(new Error("Command timed out")),
            }),
          );

        const runOutput = (cmd: ChildProcess.Command, timeout?: Duration.Input) =>
          runCommand(cmd, timeout).pipe(
            Effect.flatMap(({ stdout, stderr, code }) =>
              code === ChildProcessSpawner.ExitCode(0)
                ? Effect.succeed(stdout)
                : Effect.fail(new Error(stderr.trim() || `Exited with code ${code}`)),
            ),
          );

        const probeNullEncode = (ffmpegPath: string, encoderName: string, vaapiDevice?: string) =>
          runCommand(
            ChildProcess.make(
              ffmpegPath,
              vaapiDevice
                ? [
                    "-v",
                    "error",
                    "-vaapi_device",
                    vaapiDevice,
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=256x256:d=0.04",
                    "-vf",
                    "format=nv12,hwupload",
                    "-c:v",
                    encoderName,
                    "-f",
                    "null",
                    "-",
                  ]
                : [
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    "color=c=black:s=256x256:d=0.04",
                    "-pix_fmt",
                    "yuv420p",
                    "-c:v",
                    encoderName,
                    "-f",
                    "null",
                    "-",
                  ],
              { windowsHide: true, stdout: "ignore", forceKillAfter: "1 second" },
            ),
            "5 seconds",
          ).pipe(
            // Only a completed test can rule out a particular encoder. A timeout,
            // signal or spawn error must leave the saved choice and cache intact.
            Effect.map(({ code }) => code === ChildProcessSpawner.ExitCode(0)),
            Effect.mapError(() => new Error(`Could not test FFmpeg encoder ${encoderName}`)),
          );

        const probeCapabilities = (ffmpegPath: string): Effect.Effect<FfmpegCapabilities, Error> =>
          Effect.gen(function* () {
            const renderNodes = findVaapiRenderNodes(driDir);
            const cachePath = options?.cachePath ?? resolveCachePath();
            const binStat = yield* Effect.tryPromise({
              try: () => stat(ffmpegPath),
              catch: () => null,
            }).pipe(Effect.orElseSucceed(() => null));

            if (binStat) {
              const cached = yield* Effect.tryPromise({
                try: async () => {
                  const parsed: unknown = JSON.parse(await readFile(cachePath, "utf8"));
                  if (
                    isCapabilitiesCache(parsed) &&
                    parsed.encoders.includes(FFmpegEncoderEnum.CPU) &&
                    parsed.ffmpegPath === ffmpegPath &&
                    parsed.ffmpegMtimeMs === binStat.mtimeMs &&
                    parsed.ffmpegSize === binStat.size &&
                    JSON.stringify(parsed.renderNodes) === JSON.stringify(renderNodes)
                  ) {
                    return parsed;
                  }
                  return null;
                },
                catch: () => null,
              }).pipe(Effect.orElseSucceed(() => null));
              if (cached) return cached;
            }

            const [encodersOut, filtersOut] = yield* Effect.all(
              [
                runOutput(
                  ChildProcess.make(ffmpegPath, ["-hide_banner", "-encoders"], {
                    windowsHide: true,
                    stderr: "ignore",
                  }),
                  "5 seconds",
                ).pipe(Effect.mapError(() => new Error("Could not list FFmpeg encoders"))),
                runOutput(
                  ChildProcess.make(ffmpegPath, ["-hide_banner", "-filters"], {
                    windowsHide: true,
                    stderr: "ignore",
                  }),
                  "5 seconds",
                ).pipe(Effect.mapError(() => new Error("Could not list FFmpeg filters"))),
              ],
              { concurrency: "unbounded" },
            );

            if (!encodersOut.trim() || !filtersOut.trim()) {
              return yield* Effect.fail(new Error("FFmpeg returned an empty capability list"));
            }
            const encoderNames = new Set<string>();
            for (const line of encodersOut.split(/\r?\n/)) {
              const match = /^\s*V\S*\s+(\S+)/.exec(line);
              if (match?.[1]) encoderNames.add(match[1]);
            }
            const hasZscale = /\bzscale\b/.test(filtersOut);

            const resultEncoders: FFmpegEncoderEnum[] = [FFmpegEncoderEnum.CPU];
            const workingCodecs: string[] = [];
            for (const cpuCodec of ["libx264", "libx265", "libsvtav1"]) {
              if (encoderNames.has(cpuCodec)) workingCodecs.push(cpuCodec);
            }

            const candidates: Array<{
              readonly encoder: FFmpegEncoderEnum;
              readonly codecs: ReadonlyArray<string>;
              readonly platforms: ReadonlyArray<NodeJS.Platform>;
            }> = [
              {
                encoder: FFmpegEncoderEnum.NVIDIA,
                codecs: ["h264_nvenc", "hevc_nvenc", "av1_nvenc"],
                platforms: ["linux", "win32"],
              },
              {
                encoder: FFmpegEncoderEnum.VIDEOTOOLBOX,
                codecs: ["h264_videotoolbox", "hevc_videotoolbox"],
                platforms: ["darwin"],
              },
              {
                encoder: FFmpegEncoderEnum.INTEL,
                codecs: ["h264_qsv", "hevc_qsv", "av1_qsv"],
                platforms: ["linux", "win32"],
              },
              {
                encoder: FFmpegEncoderEnum.AMD,
                codecs: ["h264_amf", "hevc_amf", "av1_amf"],
                platforms: ["linux", "win32"],
              },
            ];

            for (const candidate of candidates) {
              if (!candidate.platforms.includes(process.platform)) continue;
              const present = candidate.codecs.filter((c) => encoderNames.has(c));
              if (present.length === 0) continue;
              const primary = present[0]!;
              const ok = yield* probeNullEncode(ffmpegPath, primary);
              if (ok) {
                resultEncoders.push(candidate.encoder);
                workingCodecs.push(...present);
              }
            }

            let vaapiDevice: string | undefined;
            if (process.platform === "linux" && renderNodes.length > 0) {
              const vaapiPresent = ["h264_vaapi", "hevc_vaapi", "av1_vaapi"].filter((c) =>
                encoderNames.has(c),
              );
              if (vaapiPresent.length > 0) {
                for (const node of renderNodes) {
                  const ok = yield* probeNullEncode(ffmpegPath, vaapiPresent[0]!, node);
                  if (ok) {
                    vaapiDevice = node;
                    resultEncoders.push(FFmpegEncoderEnum.VAAPI);
                    workingCodecs.push(...vaapiPresent);
                    break;
                  }
                }
              }
            }

            const caps: FfmpegCapabilities = {
              encoders: resultEncoders,
              availableVideoCodecs: workingCodecs,
              hasZscale,
              vaapiDevice,
            };

            if (binStat) {
              const payload: typeof DiskCapabilitiesCache.Type = {
                ...caps,
                version: 1,
                ffmpegPath,
                ffmpegMtimeMs: binStat.mtimeMs,
                ffmpegSize: binStat.size,
                renderNodes,
              };
              yield* Effect.tryPromise({
                try: async () => {
                  await mkdir(dirname(cachePath), { recursive: true });
                  await writeFile(cachePath, JSON.stringify(payload), "utf8");
                },
                catch: () => undefined,
              }).pipe(Effect.ignore);
            }

            return caps;
          });

        // Share only in-flight probes. Later requests recheck the executable
        // and render devices before trusting the result on disk.
        const pendingProbes = yield* Cache.make({
          lookup: probeCapabilities,
          capacity: 4,
          timeToLive: 0,
        });
        const detectCapabilities = (ffmpegPath: string) => Cache.get(pendingProbes, ffmpegPath);

        const getVendorIds = Effect.gen(function* () {
          switch (process.platform) {
            case "linux": {
              if (!findExecutable("lspci")) {
                return readLinuxSysfsVendorIds(sysfsDir);
              }
              const lspciResult = yield* Effect.result(
                runOutput(ChildProcess.make("lspci", ["-n"])),
              );
              if (lspciResult._tag === "Success") {
                const parsed = parseLinuxVendorIds(lspciResult.success);
                return parsed.length > 0 ? parsed : readLinuxSysfsVendorIds(sysfsDir);
              }
              const fallback = readLinuxSysfsVendorIds(sysfsDir);
              if (fallback.length > 0) return fallback;
              return yield* Effect.fail(lspciResult.failure);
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
              return [];
            }
            default:
              return [];
          }
        });

        const detectWithStatus: Effect.Effect<EncoderDetectionResult> = Effect.gen(function* () {
          if (Option.isSome(maybeResolver)) {
            const ffmpegPath = yield* maybeResolver.value
              .resolveBinary("ffmpeg")
              .pipe(Effect.mapError(() => new Error("FFmpeg is unavailable")));
            const caps = yield* detectCapabilities(ffmpegPath);
            return { encoders: caps.encoders };
          }
          const vendorIds = yield* getVendorIds;
          return {
            encoders: mapVendorIdsForPlatform(vendorIds, process.platform, {
              hasLinuxAmfRuntime: process.platform === "linux" ? hasLinuxAmfRuntime() : undefined,
              hasVaapiDevice:
                process.platform === "linux" ? findVaapiRenderNodes(driDir).length > 0 : false,
            }),
          };
        }).pipe(
          Effect.timeoutOrElse({
            duration: "10 seconds",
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

        return SystemEncoders.of({
          detectSupportedEncoders,
          detectWithStatus,
          detectCapabilities,
        });
      }),
    );
  }

  static readonly layer = SystemEncoders.makeLayer();
}
