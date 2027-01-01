import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import type { PreferenceUpdate } from "@grabbr/shared/preferences";
import { Context, Effect, Layer, Queue, Stream } from "effect";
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
    readonly refreshEncoders: Effect.Effect<void>;
    readonly encoderChanges: Stream.Stream<void>;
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

    // A cold hardware probe can take several seconds. Serve saved preferences
    // immediately and notify the window only after the new values are committed.
    const requests = yield* Queue.sliding<void>(1);
    const changes = yield* Queue.sliding<void>(1);
    const refreshEncoders = Queue.offer(requests, undefined).pipe(Effect.asVoid);
    const detect = Effect.gen(function* () {
      const result = encodersService.detectWithStatus
        ? yield* encodersService.detectWithStatus
        : { encoders: yield* encodersService.detectSupportedEncoders };
      // FFmpeg changed during detection. Discard the superseded result.
      if (yield* Queue.size(requests)) return;
      const current = yield* repo.getAll;
      const updates: PreferenceUpdate[] = [];
      if (!arraysEqual(current.supportedEncoders, result.encoders)) {
        updates.push({ key: "supportedEncoders", value: result.encoders });
      }
      const nextError = result.error ?? "";
      if ((current.encoderDetectionError ?? "") !== nextError) {
        updates.push({ key: "encoderDetectionError", value: nextError });
      }

      const selectedEncoder = current.video.custom.postProcessing.postProcessorArgs.encoder;
      // Only downgrade the saved encoder when detection succeeded cleanly, never on transient errors.
      if (!result.error && !result.encoders.includes(selectedEncoder)) {
        updates.push({
          key: "video.custom.postProcessing.postProcessorArgs.encoder",
          value: FFmpegEncoderEnum.CPU,
        });
      }
      if (updates.length > 0) {
        yield* repo
          .setMany(updates)
          .pipe(Effect.andThen(Queue.offer(changes, undefined)), Effect.ignore);
      }
    });

    yield* Effect.gen(function* () {
      // Setup records broken installations before the first encoder probe.
      yield* BinarySetup.use((setup) => setup.cleanupLegacyFfmpeg);
      yield* refreshEncoders;
      yield* Queue.take(requests).pipe(Effect.andThen(detect), Effect.forever);
    }).pipe(Effect.forkScoped);

    return StartupStatus.of({
      refreshEncoders,
      encoderChanges: Stream.fromQueue(changes),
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
