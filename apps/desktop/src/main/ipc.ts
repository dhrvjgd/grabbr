import {
  type AppRequests,
  CancelDownloadParamsSchema,
  OpenExternalUrlParamsSchema,
  requestChannel,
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
import { Effect, ManagedRuntime, Schema } from "effect";
import { ipcMain } from "electron";

import { BinarySetupError, InvalidPreferenceError } from "./errors.ts";
import { type AppEnvironment, StartupStatus } from "./runtime.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { BinaryUpdateStateService } from "./services/BinaryUpdateState.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { DownloadManager } from "./services/DownloadManager.ts";
import { PreferencesRepository } from "./services/PreferencesRepository.ts";
import { YtDlpService } from "./services/YtDlpService.ts";

const decodeStartDownload = Schema.decodeUnknownEffect(StartDownloadParamsSchema);
const decodeCancelDownload = Schema.decodeUnknownEffect(CancelDownloadParamsSchema);
const decodeSelectFile = Schema.decodeUnknownEffect(SelectFileParamsSchema);
const decodeShowItemInFolder = Schema.decodeUnknownEffect(ShowItemInFolderParamsSchema);
const decodeOpenExternalUrl = Schema.decodeUnknownEffect(OpenExternalUrlParamsSchema);
const decodeSetPreference = Schema.decodeUnknownEffect(SetPreferenceParamsSchema);

type Handlers = {
  [K in keyof AppRequests]: AppRequests[K]["params"] extends void
    ? () => Promise<AppRequests[K]["response"]>
    : (rawParams: unknown) => Promise<AppRequests[K]["response"]>;
};

export const registerIpcHandlers = <E>(
  runtime: ManagedRuntime.ManagedRuntime<AppEnvironment, E>,
): (() => void) => {
  const handlers: Handlers = {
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

    clearPreferences: () => runtime.runPromise(PreferencesRepository.use((repo) => repo.reset())),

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

    useSystemFfmpeg: () =>
      runtime.runPromise(
        Effect.gen(function* () {
          const updateState = yield* BinaryUpdateStateService;
          const downloads = yield* DownloadManager;
          const binarySetup = yield* BinarySetup;

          const current = yield* updateState.getState;
          if (current.ytDlp === "checking" || current.ytDlp === "updating") {
            return yield* new BinarySetupError({
              binary: "ffmpeg",
              message: "Wait for the yt-dlp update to finish",
            });
          }
          if (current.ffmpeg === "updating") {
            return yield* new BinarySetupError({
              binary: "ffmpeg",
              message: "Wait for the FFmpeg update to finish",
            });
          }

          const lock = yield* downloads.beginBinaryUpdate("ffmpeg");
          if (lock !== "started") {
            return yield* new BinarySetupError({
              binary: "ffmpeg",
              message:
                lock === "downloads-active"
                  ? "Cannot switch FFmpeg while downloads are in progress"
                  : "Another binary update is already in progress",
            });
          }

          return yield* binarySetup.removeManagedFfmpeg.pipe(
            Effect.ensuring(downloads.endBinaryUpdate),
          );
        }),
      ),

    removeDownloadedBinaries: () =>
      runtime.runPromise(
        Effect.gen(function* () {
          const updateState = yield* BinaryUpdateStateService;
          const downloads = yield* DownloadManager;
          const binarySetup = yield* BinarySetup;

          const current = yield* updateState.getState;
          if (current.ytDlp === "checking" || current.ytDlp === "updating") {
            return yield* new BinarySetupError({
              binary: "binaries",
              message: "Wait for the yt-dlp update to finish",
            });
          }
          if (current.ffmpeg === "updating") {
            return yield* new BinarySetupError({
              binary: "binaries",
              message: "Wait for the FFmpeg update to finish",
            });
          }

          const lock = yield* downloads.beginBinaryUpdate("ffmpeg");
          if (lock !== "started") {
            return yield* new BinarySetupError({
              binary: "binaries",
              message:
                lock === "downloads-active"
                  ? "Cannot remove downloaded tools while downloads are in progress"
                  : "Another binary update is already in progress",
            });
          }

          return yield* binarySetup.removeDownloadedBinaries.pipe(
            Effect.ensuring(downloads.endBinaryUpdate),
          );
        }),
      ),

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

    applyUpdate: () => runtime.runPromise(DesktopBridge.use((bridge) => bridge.applyUpdate)),
  };

  const channels: string[] = [];
  for (const [name, handler] of Object.entries(handlers)) {
    const channel = requestChannel(name as keyof AppRequests);
    channels.push(channel);
    ipcMain.handle(channel, (_event, rawParams) =>
      (handler as (params: unknown) => Promise<unknown>)(rawParams),
    );
  }

  return () => {
    for (const channel of channels) {
      ipcMain.removeHandler(channel);
    }
  };
};
