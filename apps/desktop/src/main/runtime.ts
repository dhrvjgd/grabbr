import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import { Context, Deferred, Effect, Layer } from "effect";
import type { ChildProcessSpawner } from "effect/process";

import { BinaryResolver } from "./services/BinaryResolver.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { BinaryUpdateStateService } from "./services/BinaryUpdateState.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { DownloadEvents } from "./services/DownloadEvents.ts";
import { DownloadManager } from "./services/DownloadManager.ts";
import { NodeChildProcessSpawnerLayer } from "./services/NodeChildProcessSpawner.ts";
import { PreferencesRepository } from "./services/PreferencesRepository.ts";
import { SystemEncoders } from "./services/SystemEncoders.ts";
import { YtDlpService } from "./services/YtDlpService.ts";

export class StartupStatus extends Context.Service<
  StartupStatus,
  {
    readonly awaitReady: Effect.Effect<void>;
  }
>()("grabbr/desktop/StartupStatus") {}

export type AppEnvironment =
  | ChildProcessSpawner.ChildProcessSpawner
  | BinaryResolver
  | BinarySetup
  | BinaryUpdateStateService
  | SystemEncoders
  | PreferencesRepository
  | DownloadEvents
  | DownloadManager
  | YtDlpService
  | DesktopBridge
  | StartupStatus;

const arraysEqual = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
  a.length === b.length && a.every((item, idx) => item === b[idx]);

export const BootstrapPreferencesLayer = Layer.effect(
  StartupStatus,
  Effect.gen(function* () {
    const repo = yield* PreferencesRepository;
    const bridge = yield* DesktopBridge;
    const encodersService = yield* SystemEncoders;

    const version = yield* bridge.getLocalVersion.pipe(Effect.catch(() => Effect.succeed("0.0.0")));
    const prefs = yield* repo.getAll;
    if (prefs.appVersion !== version) {
      yield* repo.set("appVersion", version).pipe(Effect.ignore);
    }

    const ready = yield* Deferred.make<void>();

    // Run GPU detection in background so BrowserWindow creation is not delayed
    // (especially on Windows where PowerShell CIM queries can take 1-3 seconds).
    yield* Effect.gen(function* () {
      const result = encodersService.detectWithStatus
        ? yield* encodersService.detectWithStatus
        : { encoders: yield* encodersService.detectSupportedEncoders };
      const current = yield* repo.getAll;
      const nextEncoders = [...result.encoders] as FFmpegEncoderEnum[];
      if (!arraysEqual(current.supportedEncoders, nextEncoders)) {
        yield* repo.set("supportedEncoders", nextEncoders).pipe(Effect.ignore);
      }
      const nextError = result.error ?? "";
      if ((current.encoderDetectionError ?? "") !== nextError) {
        yield* repo.set("encoderDetectionError", nextError).pipe(Effect.ignore);
      }

      const selectedEncoder = current.video.custom.postProcessing.postProcessorArgs.encoder;
      // Only downgrade the saved encoder when detection succeeded cleanly, never on transient errors.
      if (!result.error && !result.encoders.includes(selectedEncoder)) {
        yield* repo
          .set("video.custom.postProcessing.postProcessorArgs.encoder", FFmpegEncoderEnum.CPU)
          .pipe(Effect.ignore);
      }
    }).pipe(
      Effect.ensuring(Deferred.succeed(ready, void 0).pipe(Effect.ignore)),
      Effect.forkScoped,
    );

    return StartupStatus.of({
      awaitReady: Deferred.await(ready),
    });
  }),
);

export const makeCoreAppLayer = (options?: {
  readonly dbPath?: string;
  readonly spawnerLayer?: Layer.Layer<ChildProcessSpawner.ChildProcessSpawner>;
  readonly binaryResolverLayer?: Layer.Layer<BinaryResolver, never>;
  readonly binarySetupLayer?: Layer.Layer<
    BinarySetup,
    never,
    ChildProcessSpawner.ChildProcessSpawner
  >;
  readonly desktopBridgeLayer?: Layer.Layer<DesktopBridge>;
  readonly checkOnline?: (probeUrl: string) => Effect.Effect<boolean>;
  readonly pauseViaInterrupt?: boolean;
  readonly stagingRegistryPath?: string;
  readonly downloadArchivePath?: string;
  readonly systemEncodersLayer?: Layer.Layer<SystemEncoders>;
}) => {
  const spawner = options?.spawnerLayer ?? NodeChildProcessSpawnerLayer;
  const binaryResolver = options?.binaryResolverLayer ?? BinaryResolver.layerNoDeps;
  const prefsRepo = options?.dbPath
    ? PreferencesRepository.makeLayer(options.dbPath)
    : PreferencesRepository.layer;
  const desktopBridge = options?.desktopBridgeLayer ?? DesktopBridge.layer;

  const baseServices = Layer.mergeAll(
    spawner,
    binaryResolver,
    prefsRepo,
    desktopBridge,
    DownloadEvents.layer,
    BinaryUpdateStateService.layer,
  );

  const systemEncoders = options?.systemEncodersLayer
    ? options.systemEncodersLayer.pipe(Layer.provideMerge(baseServices))
    : SystemEncoders.layer.pipe(Layer.provideMerge(baseServices));
  const binarySetup = options?.binarySetupLayer
    ? options.binarySetupLayer.pipe(Layer.provideMerge(baseServices))
    : BinarySetup.layer.pipe(Layer.provideMerge(baseServices));
  const useCustomDownloadManager =
    options?.checkOnline !== undefined ||
    options?.pauseViaInterrupt !== undefined ||
    options?.stagingRegistryPath !== undefined ||
    options?.downloadArchivePath !== undefined ||
    options?.dbPath !== undefined;
  const downloadManager = (
    useCustomDownloadManager
      ? DownloadManager.makeLayer({
          checkOnline: options?.checkOnline,
          pauseViaInterrupt: options?.pauseViaInterrupt,
          stagingRegistryPath: options?.stagingRegistryPath,
          downloadArchivePath: options?.downloadArchivePath,
        })
      : DownloadManager.layer
  ).pipe(Layer.provideMerge(systemEncoders), Layer.provideMerge(binarySetup));
  const ytdlpService = YtDlpService.layer.pipe(Layer.provideMerge(downloadManager));

  return BootstrapPreferencesLayer.pipe(Layer.provideMerge(ytdlpService));
};

export const AppLiveLayer = makeCoreAppLayer();
