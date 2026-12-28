import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { is } from "@electron-toolkit/utils";
import {
  type AppRequests,
  CancelDownloadParamsSchema,
  OpenExternalUrlParamsSchema,
  PickFfmpegDirParamsSchema,
  PreviewCommandParamsSchema,
  ProbeUrlParamsSchema,
  requestChannel,
  SelectFileParamsSchema,
  SetPreferencesParamsSchema,
  SetupFfmpegParamsSchema,
  ShowItemInFolderParamsSchema,
  StartDownloadParamsSchema,
  type UpdateStatusPayload,
} from "@grabbr/contracts/rpc";
import { isReadOnlyPreferencePath } from "@grabbr/shared/preferences";
import { Effect, ManagedRuntime, Schema } from "effect";
import { ipcMain } from "electron";

import { BinarySetupError, InvalidPreferenceError } from "./errors.ts";
import { formatDownloadCommandPreview } from "./lib/ytdlp-args.ts";
import { type AppEnvironment, StartupStatus } from "./runtime.ts";
import { BinaryResolver } from "./services/BinaryResolver.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { BinaryUpdateStateService } from "./services/BinaryUpdateState.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { DownloadManager } from "./services/DownloadManager.ts";
import { PreferencesRepository } from "./services/PreferencesRepository.ts";
import { YtDlpService } from "./services/YtDlpService.ts";

const decodeStartDownload = Schema.decodeUnknownEffect(StartDownloadParamsSchema);
const decodeProbeUrl = Schema.decodeUnknownEffect(ProbeUrlParamsSchema);
const decodeCancelDownload = Schema.decodeUnknownEffect(CancelDownloadParamsSchema);
const decodeSelectFile = Schema.decodeUnknownEffect(SelectFileParamsSchema);
const decodeShowItemInFolder = Schema.decodeUnknownEffect(ShowItemInFolderParamsSchema);
const decodeOpenExternalUrl = Schema.decodeUnknownEffect(OpenExternalUrlParamsSchema);
const decodePreviewCommand = Schema.decodeUnknownEffect(PreviewCommandParamsSchema);
const decodeSetPreferences = Schema.decodeUnknownEffect(SetPreferencesParamsSchema);
const decodeSetupFfmpeg = Schema.decodeUnknownEffect(SetupFfmpegParamsSchema);
const decodePickFfmpegDir = Schema.decodeUnknownEffect(PickFfmpegDirParamsSchema);

type Handlers = {
  [K in keyof AppRequests]: AppRequests[K]["params"] extends void
    ? () => Promise<AppRequests[K]["response"]>
    : (rawParams: unknown) => Promise<AppRequests[K]["response"]>;
};

const isTrustedSender = (senderUrl: string | undefined): boolean => {
  if (!senderUrl) return false;
  const devUrl = is.dev ? process.env["ELECTRON_RENDERER_URL"] : undefined;
  try {
    const parsed = new URL(senderUrl);
    if (devUrl) {
      return parsed.origin === new URL(devUrl).origin;
    }
    const allowed = pathToFileURL(join(__dirname, "../renderer/index.html"));
    return parsed.protocol === "file:" && parsed.pathname === allowed.pathname;
  } catch {
    return false;
  }
};

export const registerIpcHandlers = <E>(
  runtime: ManagedRuntime.ManagedRuntime<AppEnvironment, E>,
  options?: { readonly getLastUpdateStatus?: () => UpdateStatusPayload | null },
): (() => void) => {
  const withFfmpegLock = <A, Err>(
    stateValue: "updating" | "removing",
    binaryLabel: string,
    effect: Effect.Effect<A, Err, AppEnvironment>,
  ) =>
    Effect.gen(function* () {
      const updateState = yield* BinaryUpdateStateService;
      const downloads = yield* DownloadManager;

      const current = yield* updateState.getState;
      if (current.ytDlp === "checking" || current.ytDlp === "updating") {
        return yield* new BinarySetupError({
          binary: binaryLabel,
          message:
            current.ytDlp === "checking"
              ? "Wait for the yt-dlp update check to finish"
              : "Wait for the yt-dlp update to finish",
        });
      }
      if (current.ffmpeg !== "idle") {
        return yield* new BinarySetupError({
          binary: binaryLabel,
          message: "Another FFmpeg operation is already in progress",
        });
      }

      const lock = yield* downloads.beginBinaryUpdate("ffmpeg");
      if (lock !== "started") {
        return yield* new BinarySetupError({
          binary: binaryLabel,
          message:
            lock === "downloads-active"
              ? "Cannot modify tools while downloads or previews are in progress"
              : "Another binary update is already in progress",
        });
      }

      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          yield* updateState.setFfmpeg(stateValue);
          return yield* restore(effect).pipe(
            Effect.ensuring(
              Effect.gen(function* () {
                yield* updateState.setFfmpeg("idle");
                yield* downloads.endBinaryUpdate;
              }),
            ),
          );
        }),
      );
    });

  const handlers: Handlers = {
    getPreferences: () =>
      runtime.runPromise(
        Effect.gen(function* () {
          yield* StartupStatus.use((status) => status.awaitReady).pipe(
            Effect.timeoutOrElse({ duration: "2 seconds", orElse: () => Effect.void }),
          );
          return yield* PreferencesRepository.use((repo) => repo.getAll);
        }),
      ),

    setPreferences: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const entries = yield* decodeSetPreferences(rawParams);
          const readOnly = entries.find(({ key }) => isReadOnlyPreferencePath(key));
          if (readOnly) {
            const { key } = readOnly;
            return yield* new InvalidPreferenceError({
              key,
              message: `Preference key is read-only: ${key}`,
            });
          }
          const repo = yield* PreferencesRepository;
          yield* repo.setMany(entries);
        }),
      ),

    clearPreferences: () => runtime.runPromise(PreferencesRepository.use((repo) => repo.reset())),

    resetDownloadArchive: () =>
      runtime.runPromise(DownloadManager.use((manager) => manager.resetDownloadArchive)),

    previewCommand: (rawParams) => {
      if (!is.dev) {
        return Promise.reject(new Error("Command preview is only available in development builds"));
      }
      return runtime.runPromise(
        Effect.gen(function* () {
          const { url } = yield* decodePreviewCommand(rawParams);
          const prefs = yield* PreferencesRepository.use((repo) => repo.getAll);
          const ffmpegPath = yield* BinaryResolver.use((r) =>
            r.resolveBinary("ffmpeg").pipe(Effect.orElseSucceed(() => "ffmpeg")),
          );
          const { app } = yield* Effect.promise(() => import("electron"));
          return formatDownloadCommandPreview(url, prefs, ffmpegPath, {
            archivePath: join(app.getPath("userData"), "download-archive.txt"),
          });
        }),
      );
    },

    startDownload: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { url, overwrite, saveAsPath, playlistItems, overrides } =
            yield* decodeStartDownload(rawParams);
          const manager = yield* DownloadManager;
          return yield* manager.startDownload(url, {
            overwrite,
            saveAsPath,
            playlistItems,
            overrides,
          });
        }),
      ),

    probeUrl: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { url, playlistStart, playlistEnd } = yield* decodeProbeUrl(rawParams);
          const manager = yield* DownloadManager;
          if (!manager.probeUrl) {
            throw new Error("URL preview is unavailable");
          }
          return yield* manager.probeUrl(url, { playlistStart, playlistEnd });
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

    pickFfmpegInstallDir: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { startingFolder } = yield* decodePickFfmpegDir(rawParams ?? {});
          const bridge = yield* DesktopBridge;
          return yield* bridge.pickFfmpegInstallDir(startingFolder);
        }),
      ),

    pickExistingFfmpeg: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { startingFolder } = yield* decodePickFfmpegDir(rawParams ?? {});
          const bridge = yield* DesktopBridge;
          const selectedPath = yield* bridge.pickExistingFfmpeg(startingFolder);
          if (!selectedPath) {
            return { cancelled: true as const };
          }

          const binarySetup = yield* BinarySetup;
          return yield* withFfmpegLock(
            "updating",
            "ffmpeg",
            binarySetup.useExistingFfmpeg(selectedPath).pipe(
              Effect.map((status) => ({ cancelled: false as const, status })),
              Effect.catch((err) =>
                binarySetup.getStatus.pipe(
                  Effect.map((status) => ({
                    cancelled: false as const,
                    status,
                    error: err.message,
                  })),
                ),
              ),
            ),
          ).pipe(
            Effect.catch((err) =>
              binarySetup.getStatus.pipe(
                Effect.map((status) => ({
                  cancelled: false as const,
                  status,
                  error: err.message,
                })),
              ),
            ),
          );
        }),
      ),

    removeDownloadedBinaries: () =>
      runtime.runPromise(
        withFfmpegLock(
          "removing",
          "binaries",
          BinarySetup.use((setup) => setup.removeDownloadedBinaries),
        ),
      ),

    ffmpegUpdate: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { targetDir } = yield* decodeSetupFfmpeg(rawParams ?? {});
          return yield* withFfmpegLock(
            "updating",
            "ffmpeg",
            Effect.gen(function* () {
              const binarySetup = yield* BinarySetup;
              yield* binarySetup.setupFfmpeg({
                ...(targetDir ? { targetDir } : {}),
                forceDownload: true,
              });
              const version = yield* binarySetup.getFfmpegVersion;
              return { version };
            }),
          );
        }),
      ),

    getBinaryUpdateState: () =>
      runtime.runPromise(BinaryUpdateStateService.use((state) => state.getState)),

    getBinariesStatus: () => runtime.runPromise(BinarySetup.use((setup) => setup.getStatus)),

    setupFfmpeg: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { targetDir } = yield* decodeSetupFfmpeg(rawParams ?? {});
          yield* withFfmpegLock(
            "updating",
            "ffmpeg",
            BinarySetup.use((setup) => setup.setupFfmpeg(targetDir ? { targetDir } : undefined)),
          );
        }),
      ),

    setupYtdlp: () =>
      runtime.runPromise(
        Effect.gen(function* () {
          const updateState = yield* BinaryUpdateStateService;
          const downloads = yield* DownloadManager;

          const current = yield* updateState.getState;
          if (current.ytDlp !== "idle") {
            return yield* new BinarySetupError({
              binary: "yt-dlp",
              message: "Wait for the yt-dlp operation to finish",
            });
          }
          if (current.ffmpeg !== "idle") {
            return yield* new BinarySetupError({
              binary: "yt-dlp",
              message: "Wait for the FFmpeg operation to finish",
            });
          }

          const lock = yield* downloads.beginBinaryUpdate("yt-dlp");
          if (lock !== "started") {
            return yield* new BinarySetupError({
              binary: "yt-dlp",
              message:
                lock === "downloads-active"
                  ? "Cannot install yt-dlp while downloads or previews are in progress"
                  : "Another binary update is already in progress",
            });
          }

          yield* Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              yield* updateState.setYtDlp("updating");
              return yield* restore(BinarySetup.use((setup) => setup.setupYtDlp)).pipe(
                Effect.ensuring(
                  Effect.gen(function* () {
                    yield* updateState.setYtDlp("idle");
                    yield* downloads.endBinaryUpdate;
                  }),
                ),
              );
            }),
          );
        }),
      ),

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

    openFile: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { filePath } = yield* decodeShowItemInFolder(rawParams);
          const bridge = yield* DesktopBridge;
          if (!bridge.openFile) {
            throw new Error("Opening files is unavailable");
          }
          yield* bridge.openFile(filePath);
        }),
      ),

    showItemInFolder: (rawParams) =>
      runtime.runPromise(
        Effect.gen(function* () {
          const { filePath } = yield* decodeShowItemInFolder(rawParams);
          const bridge = yield* DesktopBridge;
          yield* bridge.showItemInFolder(filePath);
        }),
      ),

    applyUpdate: () => runtime.runPromise(DesktopBridge.use((bridge) => bridge.applyUpdate)),

    checkAppUpdate: () =>
      runtime.runPromise(
        Effect.gen(function* () {
          const bridge = yield* DesktopBridge;
          if (bridge.checkForUpdates) {
            yield* bridge.checkForUpdates;
          }
        }),
      ),

    getUpdateStatus: async () => options?.getLastUpdateStatus?.() ?? null,
  };

  const channels: string[] = [];
  for (const [name, handler] of Object.entries(handlers)) {
    const channel = requestChannel(name as keyof AppRequests);
    channels.push(channel);
    ipcMain.handle(channel, (event, rawParams) => {
      if (!isTrustedSender(event.senderFrame?.url)) {
        throw new Error(`Rejected IPC request from untrusted frame`);
      }
      return (handler as (params: unknown) => Promise<unknown>)(rawParams);
    });
  }

  return () => {
    for (const channel of channels) {
      ipcMain.removeHandler(channel);
    }
  };
};
