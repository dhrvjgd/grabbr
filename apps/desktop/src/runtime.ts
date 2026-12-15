import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { Effect, Layer, Path } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import { BinaryResolver } from "./services/BinaryResolver.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { BunChildProcessSpawnerLayer } from "./services/BunChildProcessSpawner.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { DownloadEvents } from "./services/DownloadEvents.ts";
import { DownloadManager } from "./services/DownloadManager.ts";
import { PreferencesRepository } from "./services/PreferencesRepository.ts";
import { SingleInstanceLayer } from "./services/SingleInstance.ts";
import { SystemEncoders } from "./services/SystemEncoders.ts";
import { YtDlpService } from "./services/YtDlpService.ts";

export type AppEnvironment =
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner
  | BinaryResolver
  | BinarySetup
  | SystemEncoders
  | PreferencesRepository
  | DownloadEvents
  | DownloadManager
  | YtDlpService
  | DesktopBridge;

export const BootstrapPreferencesLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const repo = yield* PreferencesRepository;
    const bridge = yield* DesktopBridge;
    const encodersService = yield* SystemEncoders;

    const version = yield* bridge.getLocalVersion.pipe(Effect.catch(() => Effect.succeed("0.0.0")));
    yield* repo.set("appVersion", version).pipe(Effect.ignore);

    const prefs = yield* repo.getAll;
    const result = encodersService.detectWithStatus
      ? yield* encodersService.detectWithStatus
      : { encoders: yield* encodersService.detectSupportedEncoders };
    yield* repo
      .set("supportedEncoders", [...result.encoders] as FFmpegEncoderEnum[])
      .pipe(Effect.ignore);
    yield* repo.set("encoderDetectionError", result.error ?? "").pipe(Effect.ignore);

    const selectedEncoder = prefs.video.custom.postProcessing.postProcessorArgs.encoder;
    if (!result.encoders.includes(selectedEncoder)) {
      yield* repo
        .set("video.custom.postProcessing.postProcessorArgs.encoder", FFmpegEncoderEnum.CPU)
        .pipe(Effect.ignore);
    }
  }),
);

export const makeCoreAppLayer = (options?: {
  readonly dbPath?: string;
  readonly spawnerLayer?: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>;
  readonly binaryResolverLayer?: Layer.Layer<BinaryResolver, any>;
  readonly binarySetupLayer?: Layer.Layer<
    BinarySetup,
    never,
    ChildProcessSpawner.ChildProcessSpawner | Path.Path
  >;
  readonly desktopBridgeLayer?: Layer.Layer<DesktopBridge>;
  readonly systemEncodersLayer?: Layer.Layer<SystemEncoders>;
}) => {
  const spawner = options?.spawnerLayer ?? BunChildProcessSpawnerLayer;
  const binaryResolver =
    options?.binaryResolverLayer ?? BinaryResolver.layerNoDeps.pipe(Layer.provide(Path.layer));
  const prefsRepo = options?.dbPath
    ? PreferencesRepository.makeLayer(options.dbPath)
    : PreferencesRepository.layer;
  const desktopBridge = options?.desktopBridgeLayer ?? DesktopBridge.layer;

  const baseServices = Layer.mergeAll(
    Path.layer,
    spawner,
    binaryResolver,
    prefsRepo,
    desktopBridge,
    DownloadEvents.layer,
  );

  const systemEncoders = options?.systemEncodersLayer
    ? options.systemEncodersLayer.pipe(Layer.provideMerge(baseServices))
    : SystemEncoders.layer.pipe(Layer.provideMerge(baseServices));
  const binarySetup = options?.binarySetupLayer
    ? options.binarySetupLayer.pipe(Layer.provideMerge(baseServices))
    : BinarySetup.layer.pipe(Layer.provideMerge(baseServices));
  const downloadManager = DownloadManager.layer.pipe(
    Layer.provideMerge(systemEncoders),
    Layer.provideMerge(binarySetup),
  );
  const ytdlpService = YtDlpService.layer.pipe(Layer.provideMerge(downloadManager));

  return BootstrapPreferencesLayer.pipe(Layer.provideMerge(ytdlpService));
};

export const AppLiveLayer = Layer.mergeAll(makeCoreAppLayer(), SingleInstanceLayer);
