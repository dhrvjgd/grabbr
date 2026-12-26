import { access } from "node:fs/promises";

import type { UpdateStatusPayload } from "@grabbr/contracts/rpc";
import { validateExternalHttpUrl } from "@grabbr/shared/url";
import { Context, Effect, Layer } from "effect";

import { DesktopBridgeError } from "../errors.ts";
import { findExistingStartFolder } from "../lib/ffmpeg-toolchain.ts";

const errorMessage = (cause: unknown): string =>
  cause instanceof Error && cause.message ? cause.message : String(cause);

export class DesktopBridge extends Context.Service<
  DesktopBridge,
  {
    readonly selectFolder: Effect.Effect<string | null, DesktopBridgeError>;
    readonly selectFile: (
      extensions?: ReadonlyArray<string>,
    ) => Effect.Effect<string | null, DesktopBridgeError>;
    readonly pickFfmpegInstallDir: (
      startingFolder?: string,
    ) => Effect.Effect<string | null, DesktopBridgeError>;
    readonly pickExistingFfmpeg: (
      startingFolder?: string,
    ) => Effect.Effect<string | null, DesktopBridgeError>;
    readonly openFile?: (filePath: string) => Effect.Effect<void, DesktopBridgeError>;
    readonly showItemInFolder: (filePath: string) => Effect.Effect<void, DesktopBridgeError>;
    readonly openExternalUrl: (url: string) => Effect.Effect<void, DesktopBridgeError>;
    readonly applyUpdate: Effect.Effect<void, DesktopBridgeError>;
    readonly checkForUpdates?: Effect.Effect<void, DesktopBridgeError>;
    readonly getLocalVersion: Effect.Effect<string, DesktopBridgeError>;
    readonly getLocalChannel: Effect.Effect<string, DesktopBridgeError>;
    readonly startAutoUpdater: (
      onStatus: (status: UpdateStatusPayload) => void,
    ) => Effect.Effect<void, DesktopBridgeError>;
  }
>()("grabbr/desktop/DesktopBridge") {
  static readonly layer: Layer.Layer<DesktopBridge> = Layer.unwrap(
    Effect.promise(async () => {
      const [{ app, BrowserWindow, dialog, shell }, updaterModule] = await Promise.all([
        import("electron"),
        import("electron-updater"),
      ]);
      // Node's ESM wrapper over CJS electron-updater exposes dynamic getters on `.default`.
      const autoUpdater =
        updaterModule.autoUpdater ??
        (
          updaterModule as unknown as {
            default?: { autoUpdater?: typeof updaterModule.autoUpdater };
          }
        ).default?.autoUpdater;
      if (!autoUpdater) {
        throw new Error("electron-updater did not export autoUpdater");
      }

      let updaterListenersBound = false;
      let downloadStarted = false;
      let manualCheckPending = false;
      let statusSink: ((status: UpdateStatusPayload) => void) | null = null;

      const activeWindow = () =>
        BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];

      const ensureFileExists = async (filePath: string, operation: string): Promise<void> => {
        try {
          await access(filePath);
        } catch {
          throw new DesktopBridgeError({
            operation,
            message: "File was moved or deleted",
          });
        }
      };

      return Layer.succeed(DesktopBridge)(
        DesktopBridge.of({
          selectFolder: Effect.tryPromise({
            try: async () => {
              const options: Electron.OpenDialogOptions = {
                defaultPath: app.getPath("home"),
                properties: ["openDirectory"],
              };
              const win = activeWindow();
              const result = win
                ? await dialog.showOpenDialog(win, options)
                : await dialog.showOpenDialog(options);
              return result.canceled ? null : (result.filePaths[0] ?? null);
            },
            catch: (cause) =>
              new DesktopBridgeError({
                operation: "selectFolder",
                message: errorMessage(cause),
                cause,
              }),
          }),

          selectFile: (extensions) =>
            Effect.tryPromise({
              try: async () => {
                const normalizedExts = (extensions ?? [])
                  .map((ext) => ext.trim().replace(/^\.+/, ""))
                  .filter(Boolean);
                const options: Electron.OpenDialogOptions = {
                  defaultPath: app.getPath("home"),
                  properties: ["openFile"],
                  filters:
                    normalizedExts.length > 0
                      ? [{ name: "Files", extensions: normalizedExts }]
                      : undefined,
                };
                const win = activeWindow();
                const result = win
                  ? await dialog.showOpenDialog(win, options)
                  : await dialog.showOpenDialog(options);
                return result.canceled ? null : (result.filePaths[0] ?? null);
              },
              catch: (cause) =>
                new DesktopBridgeError({
                  operation: "selectFile",
                  message: errorMessage(cause),
                  cause,
                }),
            }),

          pickFfmpegInstallDir: (startingFolder) =>
            Effect.tryPromise({
              try: async () => {
                const options: Electron.OpenDialogOptions = {
                  title: "Choose FFmpeg download folder",
                  defaultPath: findExistingStartFolder(startingFolder),
                  properties: ["openDirectory", "createDirectory"],
                };
                const win = activeWindow();
                const result = win
                  ? await dialog.showOpenDialog(win, options)
                  : await dialog.showOpenDialog(options);
                return result.canceled ? null : (result.filePaths[0] ?? null);
              },
              catch: (cause) =>
                new DesktopBridgeError({
                  operation: "pickFfmpegInstallDir",
                  message: errorMessage(cause),
                  cause,
                }),
            }),

          pickExistingFfmpeg: (startingFolder) =>
            Effect.tryPromise({
              try: async () => {
                const options: Electron.OpenDialogOptions = {
                  title: "Select ffmpeg executable",
                  defaultPath: findExistingStartFolder(startingFolder),
                  properties: ["openFile"],
                  ...(process.platform === "win32"
                    ? {
                        filters: [
                          { name: "FFmpeg executable", extensions: ["exe"] },
                          { name: "All files", extensions: ["*"] },
                        ],
                      }
                    : {}),
                };
                const win = activeWindow();
                const result = win
                  ? await dialog.showOpenDialog(win, options)
                  : await dialog.showOpenDialog(options);
                return result.canceled ? null : (result.filePaths[0] ?? null);
              },
              catch: (cause) =>
                new DesktopBridgeError({
                  operation: "pickExistingFfmpeg",
                  message: errorMessage(cause),
                  cause,
                }),
            }),

          openFile: (filePath) =>
            Effect.tryPromise({
              try: async () => {
                await ensureFileExists(filePath, "openFile");
                const err = await shell.openPath(filePath);
                if (err) {
                  throw new DesktopBridgeError({
                    operation: "openFile",
                    message: err,
                  });
                }
              },
              catch: (cause) =>
                cause instanceof DesktopBridgeError
                  ? cause
                  : new DesktopBridgeError({
                      operation: "openFile",
                      message: errorMessage(cause),
                      cause,
                    }),
            }),

          showItemInFolder: (filePath) =>
            Effect.tryPromise({
              try: async () => {
                await ensureFileExists(filePath, "showItemInFolder");
                shell.showItemInFolder(filePath);
              },
              catch: (cause) =>
                cause instanceof DesktopBridgeError
                  ? cause
                  : new DesktopBridgeError({
                      operation: "showItemInFolder",
                      message: errorMessage(cause),
                      cause,
                    }),
            }),

          openExternalUrl: (url) =>
            Effect.tryPromise({
              try: () => shell.openExternal(validateExternalHttpUrl(url)),
              catch: (cause) =>
                new DesktopBridgeError({
                  operation: "openExternalUrl",
                  message: errorMessage(cause),
                  cause,
                }),
            }),

          applyUpdate: Effect.try({
            try: () => {
              autoUpdater.quitAndInstall();
            },
            catch: (cause) =>
              new DesktopBridgeError({
                operation: "applyUpdate",
                message: errorMessage(cause),
                cause,
              }),
          }),

          checkForUpdates: Effect.tryPromise({
            try: async () => {
              manualCheckPending = true;
              statusSink?.({ status: "checking" });
              await autoUpdater.checkForUpdates();
            },
            catch: (cause) => {
              manualCheckPending = false;
              return new DesktopBridgeError({
                operation: "checkForUpdates",
                message: errorMessage(cause),
                cause,
              });
            },
          }),

          getLocalVersion: Effect.sync(() => app.getVersion()),

          getLocalChannel: Effect.sync(() => (app.isPackaged ? "stable" : "dev")),

          startAutoUpdater: (onStatus) =>
            Effect.tryPromise({
              try: async () => {
                statusSink = onStatus;
                autoUpdater.autoDownload = true;
                autoUpdater.autoInstallOnAppQuit = true;

                if (!updaterListenersBound) {
                  updaterListenersBound = true;

                  autoUpdater.on("checking-for-update", () => {
                    if (manualCheckPending) {
                      statusSink?.({ status: "checking" });
                    }
                  });

                  autoUpdater.on("update-available", (info) => {
                    manualCheckPending = false;
                    downloadStarted = true;
                    statusSink?.({
                      status: "update-available",
                      version: info?.version,
                    });
                  });

                  autoUpdater.on("update-not-available", (info) => {
                    if (manualCheckPending) {
                      manualCheckPending = false;
                      statusSink?.({
                        status: "up-to-date",
                        version: info?.version,
                      });
                    }
                  });

                  autoUpdater.on("download-progress", (progress) => {
                    statusSink?.({
                      status: "downloading",
                      percent: Math.round(progress.percent ?? 0),
                    });
                  });

                  autoUpdater.on("update-downloaded", (info) => {
                    downloadStarted = false;
                    manualCheckPending = false;
                    statusSink?.({
                      status: "download-complete",
                      version: info?.version,
                    });
                  });

                  autoUpdater.on("error", (error) => {
                    const wasDownloading = downloadStarted;
                    const wasManual = manualCheckPending;
                    downloadStarted = false;
                    manualCheckPending = false;
                    if (!wasDownloading && !wasManual) {
                      console.warn("Update check failed:", error);
                      return;
                    }
                    statusSink?.({
                      status: "error",
                      error: error instanceof Error ? error.message : String(error),
                    });
                  });
                }

                await autoUpdater.checkForUpdates();
              },
              catch: (cause) =>
                new DesktopBridgeError({
                  operation: "startAutoUpdater",
                  message: errorMessage(cause),
                  cause,
                }),
            }),
        }),
      );
    }),
  );
}
