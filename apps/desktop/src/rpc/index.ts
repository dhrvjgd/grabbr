import {
  type AppRPC,
  CancelDownloadParamsSchema,
  OpenExternalUrlParamsSchema,
  SelectFileParamsSchema,
  SetPreferenceParamsSchema,
  ShowItemInFolderParamsSchema,
  StartDownloadParamsSchema,
} from "@grabbr/contracts/rpc";
import {
  isReadOnlyPreferencePath,
  type PreferenceKey,
  type PreferenceMap,
} from "@grabbr/shared/preferences";
import { Cause, Effect, Exit, ManagedRuntime, Schema } from "effect";
import { BrowserView } from "electrobun/main/browser-view";

import { BinarySetupError, InvalidPreferenceError } from "../errors.ts";
import { type AppEnvironment, StartupStatus } from "../runtime.ts";
import { BinarySetup } from "../services/BinarySetup.ts";
import { BinaryUpdateStateService } from "../services/BinaryUpdateState.ts";
import { DesktopBridge } from "../services/DesktopBridge.ts";
import { DownloadManager } from "../services/DownloadManager.ts";
import { PreferencesRepository } from "../services/PreferencesRepository.ts";
import { YtDlpService } from "../services/YtDlpService.ts";

const decodeStartDownload = Schema.decodeUnknownEffect(StartDownloadParamsSchema);
const decodeCancelDownload = Schema.decodeUnknownEffect(CancelDownloadParamsSchema);
const decodeSelectFile = Schema.decodeUnknownEffect(SelectFileParamsSchema);
const decodeShowItemInFolder = Schema.decodeUnknownEffect(ShowItemInFolderParamsSchema);
const decodeOpenExternalUrl = Schema.decodeUnknownEffect(OpenExternalUrlParamsSchema);
const decodeSetPreference = Schema.decodeUnknownEffect(SetPreferenceParamsSchema);

export const createAppRpc = <E>(runtime: ManagedRuntime.ManagedRuntime<AppEnvironment, E>) =>
  BrowserView.defineRPC<AppRPC>({
    maxRequestTime: Infinity,
    handlers: {
      requests: {
        getPreferences: () =>
          runtime.runPromise(
            Effect.gen(function* () {
              // Outlast SystemEncoders' own 6s detection timeout so the
              // saved encoder list is settled before prefs are read.
              yield* StartupStatus.use((status) => status.awaitReady).pipe(
                Effect.timeoutOrElse({ duration: "8 seconds", orElse: () => Effect.void }),
              );
              return yield* PreferencesRepository.use((repo) => repo.getAll);
            }),
          ),

        setPreference: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { key, value } = yield* decodeSetPreference(rawParams);
              if (isReadOnlyPreferencePath(key)) {
                return yield* new InvalidPreferenceError({
                  key,
                  message: `Preference key is read-only: ${key}`,
                });
              }
              const repo = yield* PreferencesRepository;
              yield* repo.set(key as PreferenceKey, value as PreferenceMap[PreferenceKey]);
            }),
          ),

        clearPreferences: () =>
          runtime.runPromise(PreferencesRepository.use((repo) => repo.reset())),

        startDownload: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { url } = yield* decodeStartDownload(rawParams);
              const manager = yield* DownloadManager;
              return yield* manager.startDownload(url);
            }),
          ),

        cancelDownload: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { id } = yield* decodeCancelDownload(rawParams);
              const manager = yield* DownloadManager;
              yield* manager.cancelDownload(id);
            }),
          ),

        pauseDownload: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { id } = yield* decodeCancelDownload(rawParams);
              const manager = yield* DownloadManager;
              yield* manager.pauseDownload(id);
            }),
          ),

        resumeDownload: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { id } = yield* decodeCancelDownload(rawParams);
              const manager = yield* DownloadManager;
              yield* manager.resumeDownload(id);
            }),
          ),

        ytdlpUpdate: () => runtime.runPromise(YtDlpService.use((ytdlp) => ytdlp.update)),

        ytdlpVersion: () => runtime.runPromise(YtDlpService.use((ytdlp) => ytdlp.getVersion)),

        ffmpegVersion: () => runtime.runPromise(BinarySetup.use((setup) => setup.getFfmpegVersion)),

        ffmpegUpdate: () =>
          runtime.runPromise(
            Effect.gen(function* () {
              const updateState = yield* BinaryUpdateStateService;
              const downloads = yield* DownloadManager;
              const binarySetup = yield* BinarySetup;

              const current = yield* updateState.getState;
              if (current.ytDlp === "checking") {
                return yield* new BinarySetupError({
                  binary: "ffmpeg",
                  message: "Wait for the yt-dlp update check to finish",
                });
              }
              if (current.ytDlp === "updating") {
                return yield* new BinarySetupError({
                  binary: "ffmpeg",
                  message: "Wait for the yt-dlp update to finish",
                });
              }
              if (current.ffmpeg === "updating") {
                return yield* new BinarySetupError({
                  binary: "ffmpeg",
                  message: "An FFmpeg update is already in progress",
                });
              }

              const lock = yield* downloads.beginBinaryUpdate("ffmpeg");
              if (lock !== "started") {
                return yield* new BinarySetupError({
                  binary: "ffmpeg",
                  message:
                    lock === "downloads-active"
                      ? "Cannot update FFmpeg while downloads are in progress"
                      : "Another binary update is already in progress",
                });
              }

              yield* updateState.setFfmpeg("updating");
              return yield* Effect.gen(function* () {
                yield* binarySetup.setupFfmpeg;
                const version = yield* binarySetup.getFfmpegVersion;
                return { version };
              }).pipe(
                Effect.ensuring(
                  Effect.gen(function* () {
                    yield* updateState.setFfmpeg("idle");
                    yield* downloads.endBinaryUpdate;
                  }),
                ),
              );
            }),
          ),

        getBinaryUpdateState: () =>
          runtime.runPromise(BinaryUpdateStateService.use((state) => state.getState)),

        getBinariesStatus: () => runtime.runPromise(BinarySetup.use((setup) => setup.getStatus)),

        setupFfmpeg: () => runtime.runPromise(BinarySetup.use((setup) => setup.setupFfmpeg)),

        setupYtdlp: () => runtime.runPromise(BinarySetup.use((setup) => setup.setupYtDlp)),

        openExternalUrl: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { url } = yield* decodeOpenExternalUrl(rawParams);
              const bridge = yield* DesktopBridge;
              yield* bridge.openExternalUrl(url);
            }),
          ),

        selectFile: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { extensions } = yield* decodeSelectFile(rawParams ?? {});
              const bridge = yield* DesktopBridge;
              return yield* bridge.selectFile(extensions);
            }),
          ),

        selectFolder: () => runtime.runPromise(DesktopBridge.use((bridge) => bridge.selectFolder)),

        showItemInFolder: (rawParams) =>
          runtime.runPromise(
            Effect.gen(function* () {
              const { filePath } = yield* decodeShowItemInFolder(rawParams);
              const bridge = yield* DesktopBridge;
              yield* bridge.showItemInFolder(filePath);
            }),
          ),

        applyUpdate: () =>
          runtime.runPromiseExit(DesktopBridge.use((bridge) => bridge.applyUpdate)).then((exit) => {
            // before-quit disposes the Effect runtime while Updater.applyUpdate()
            // is still waiting on native shutdown; interruption here is expected.
            if (Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause)) {
              return;
            }
            throw Cause.squash(exit.cause);
          }),
      },
    },
  });
