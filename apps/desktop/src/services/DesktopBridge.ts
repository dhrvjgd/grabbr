import { existsSync } from "node:fs";

import { validateExternalHttpUrl } from "@grabbr/shared/url";
import { Context, Effect, Layer } from "effect";
import { Updater, type UpdateStatusType } from "electrobun/main/updater";
import * as Utils from "electrobun/main/utils";

import { DesktopBridgeError } from "../errors.ts";

export class DesktopBridge extends Context.Service<
  DesktopBridge,
  {
    readonly selectFolder: Effect.Effect<string | null, DesktopBridgeError>;
    readonly selectFile: (
      extensions?: ReadonlyArray<string>,
    ) => Effect.Effect<string | null, DesktopBridgeError>;
    readonly showItemInFolder: (filePath: string) => Effect.Effect<void, DesktopBridgeError>;
    readonly openExternalUrl: (url: string) => Effect.Effect<void, DesktopBridgeError>;
    readonly applyUpdate: Effect.Effect<void, DesktopBridgeError>;
    readonly getLocalVersion: Effect.Effect<string, DesktopBridgeError>;
    readonly getLocalChannel: Effect.Effect<string, DesktopBridgeError>;
    readonly startAutoUpdater: (
      onStatus: (status: UpdateStatusType) => void,
    ) => Effect.Effect<void, DesktopBridgeError>;
  }
>()("grabbr/desktop/DesktopBridge") {
  static readonly layer = Layer.succeed(DesktopBridge)(
    DesktopBridge.of({
      selectFolder: Effect.tryPromise({
        try: async () => {
          const paths = await Utils.openFileDialog({
            startingFolder: Utils.paths.home,
            allowedFileTypes: "*",
            canChooseFiles: false,
            canChooseDirectory: true,
            allowsMultipleSelection: false,
          });
          return paths?.[0] ?? null;
        },
        catch: (cause) => new DesktopBridgeError({ operation: "selectFolder", cause }),
      }),

      selectFile: (extensions) =>
        Effect.tryPromise({
          try: async () => {
            const paths = await Utils.openFileDialog({
              startingFolder: Utils.paths.home,
              allowedFileTypes: extensions && extensions.length > 0 ? extensions.join(",") : "*",
              canChooseFiles: true,
              canChooseDirectory: false,
              allowsMultipleSelection: false,
            });
            return paths?.[0] ?? null;
          },
          catch: (cause) => new DesktopBridgeError({ operation: "selectFile", cause }),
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
              Utils.showItemInFolder(filePath);
            },
            catch: (cause) => new DesktopBridgeError({ operation: "showItemInFolder", cause }),
          });
        }),

      openExternalUrl: (url) =>
        Effect.try({
          try: () => {
            Utils.openExternal(validateExternalHttpUrl(url));
          },
          catch: (cause) => new DesktopBridgeError({ operation: "openExternalUrl", cause }),
        }),

      applyUpdate: Effect.tryPromise({
        try: async () => {
          try {
            await Updater.applyUpdate();
          } catch (error) {
            if (error instanceof Error && error.message === "The updater has been shut down") {
              return;
            }
            throw error;
          }
        },
        catch: (cause) => new DesktopBridgeError({ operation: "applyUpdate", cause }),
      }),

      getLocalVersion: Effect.tryPromise({
        try: () => Updater.localInfo.version(),
        catch: (cause) => new DesktopBridgeError({ operation: "getLocalVersion", cause }),
      }),

      getLocalChannel: Effect.tryPromise({
        try: () => Updater.localInfo.channel(),
        catch: (cause) => new DesktopBridgeError({ operation: "getLocalChannel", cause }),
      }),

      startAutoUpdater: (onStatus) =>
        Effect.tryPromise({
          try: async () => {
            let downloadStarted = false;
            Updater.onStatusChange((entry) => {
              if (!downloadStarted) return;
              onStatus(entry.status);
            });
            const info = await Updater.checkForUpdate();
            if (info.error) {
              console.warn("Update check failed:", info.error);
              return;
            }
            if (!info.updateAvailable) {
              return;
            }
            downloadStarted = true;
            onStatus("update-available");
            try {
              await Updater.downloadUpdate();
            } catch (error) {
              onStatus("error");
              throw error;
            }
            const downloadedInfo = Updater.updateInfo();
            if (downloadedInfo.error || !downloadedInfo.updateReady) {
              onStatus("error");
            }
          },
          catch: (cause) => new DesktopBridgeError({ operation: "startAutoUpdater", cause }),
        }),
    }),
  );
}
