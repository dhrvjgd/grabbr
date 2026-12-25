import { existsSync } from "node:fs";

import type { UpdateStatus } from "@grabbr/contracts/rpc";
import { validateExternalHttpUrl } from "@grabbr/shared/url";
import { Context, Effect, Layer } from "effect";

import { DesktopBridgeError } from "../errors.ts";
import { findExistingStartFolder } from "../lib/ffmpeg-toolchain.ts";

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
    readonly showItemInFolder: (filePath: string) => Effect.Effect<void, DesktopBridgeError>;
    readonly openExternalUrl: (url: string) => Effect.Effect<void, DesktopBridgeError>;
    readonly applyUpdate: Effect.Effect<void, DesktopBridgeError>;
    readonly getLocalVersion: Effect.Effect<string, DesktopBridgeError>;
    readonly getLocalChannel: Effect.Effect<string, DesktopBridgeError>;
    readonly startAutoUpdater: (
      onStatus: (status: UpdateStatus) => void,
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

      const activeWindow = () =>
        BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];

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
            catch: (cause) => new DesktopBridgeError({ operation: "selectFolder", cause }),
          }),

          selectFile: (extensions) =>
            Effect.tryPromise({
              try: async () => {
                const options: Electron.OpenDialogOptions = {
                  defaultPath: app.getPath("home"),
                  properties: ["openFile"],
                  filters:
                    extensions && extensions.length > 0
                      ? [{ name: "Files", extensions: [...extensions] }]
                      : undefined,
                };
                const win = activeWindow();
                const result = win
                  ? await dialog.showOpenDialog(win, options)
                  : await dialog.showOpenDialog(options);
                return result.canceled ? null : (result.filePaths[0] ?? null);
              },
              catch: (cause) => new DesktopBridgeError({ operation: "selectFile", cause }),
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
                new DesktopBridgeError({ operation: "pickFfmpegInstallDir", cause }),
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
              catch: (cause) => new DesktopBridgeError({ operation: "pickExistingFfmpeg", cause }),
            }),

          showItemInFolder: (filePath) =>
            Effect.suspend(() => {
              if (!existsSync(filePath)) {
                return Effect.fail(
                  new DesktopBridgeError({
                    operation: "showItemInFolder",
                    message: "File was moved or deleted",
                  }),
                );
              }
              return Effect.try({
                try: () => {
                  shell.showItemInFolder(filePath);
                },
                catch: (cause) => new DesktopBridgeError({ operation: "showItemInFolder", cause }),
              });
            }),

          openExternalUrl: (url) =>
            Effect.tryPromise({
              try: () => shell.openExternal(validateExternalHttpUrl(url)),
              catch: (cause) => new DesktopBridgeError({ operation: "openExternalUrl", cause }),
            }),

          applyUpdate: Effect.try({
            try: () => {
              autoUpdater.quitAndInstall();
            },
            catch: (cause) => new DesktopBridgeError({ operation: "applyUpdate", cause }),
          }),

          getLocalVersion: Effect.sync(() => app.getVersion()),

          getLocalChannel: Effect.sync(() => (app.isPackaged ? "stable" : "dev")),

          startAutoUpdater: (onStatus) =>
            Effect.tryPromise({
              try: async () => {
                let downloadStarted = false;
                autoUpdater.autoDownload = true;
                autoUpdater.autoInstallOnAppQuit = true;

                autoUpdater.on("update-available", () => {
                  downloadStarted = true;
                  onStatus("update-available");
                });

                autoUpdater.on("update-downloaded", () => {
                  onStatus("download-complete");
                });

                autoUpdater.on("error", (error) => {
                  if (!downloadStarted) {
                    console.warn("Update check failed:", error);
                    return;
                  }
                  onStatus("error");
                });

                await autoUpdater.checkForUpdates();
              },
              catch: (cause) => new DesktopBridgeError({ operation: "startAutoUpdater", cause }),
            }),
        }),
      );
    }),
  );
}
