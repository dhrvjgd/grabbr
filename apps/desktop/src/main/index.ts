import { join } from "node:path";

import { electronApp, is, optimizer } from "@electron-toolkit/utils";
import { type AppEvents, eventChannel } from "@grabbr/contracts/rpc";
import { validateExternalHttpUrl } from "@grabbr/shared/url";
import { Cause, Effect, Exit, ManagedRuntime, Stream } from "effect";
import {
  app,
  autoUpdater as nativeAutoUpdater,
  BrowserWindow,
  Menu,
  screen,
  shell,
} from "electron";

import icon from "../../resources/icon.png?asset";
import { registerIpcHandlers } from "./ipc.ts";
import { AppLiveLayer } from "./runtime.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { BinaryUpdateStateService } from "./services/BinaryUpdateState.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { type DownloadEvent, DownloadEvents } from "./services/DownloadEvents.ts";
import { YtDlpService } from "./services/YtDlpService.ts";

app.setName("Grabbr");

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let runtime: ManagedRuntime.ManagedRuntime<
  import("./runtime.ts").AppEnvironment,
  import("./errors.ts").PreferenceStoreError
> | null = null;
let unregisterIpc: (() => void) | null = null;
let ytdlpStartupTimer: ReturnType<typeof setTimeout> | undefined;
let ytdlpIntervalTimer: ReturnType<typeof setInterval> | undefined;
let ytdlpAutoUpdateStarted = false;
let autoUpdaterStarted = false;
let shutdownPromise: Promise<void> | null = null;
let readyToQuit = false;

const YTDLP_AUTO_UPDATE_INITIAL_DELAY_MS = 5_000;
const YTDLP_AUTO_UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const sendEvent = <K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(eventChannel(event), payload);
};

const forwardDownloadEvent = (event: DownloadEvent): void => {
  switch (event._tag) {
    case "DownloadInit":
      sendEvent("downloadInit", { id: event.id, url: event.url });
      break;
    case "DownloadStart":
      sendEvent("downloadStart", {
        id: event.id,
        name: event.name,
        thumbnail: event.thumbnail,
        duration: event.duration,
        totalBytes: event.totalBytes,
      });
      break;
    case "DownloadProgress":
      sendEvent("downloadProgress", {
        id: event.id,
        downloadedBytes: event.downloadedBytes,
        totalBytesEstimate: event.totalBytesEstimate,
        speed: event.speed,
        eta: event.eta,
      });
      break;
    case "DownloadStage":
      sendEvent("downloadStage", { id: event.id, stage: event.stage, percent: event.percent });
      break;
    case "DownloadPaused":
      sendEvent("downloadPaused", { id: event.id });
      break;
    case "DownloadResumed":
      sendEvent("downloadResumed", { id: event.id });
      break;
    case "DownloadComplete":
      sendEvent("downloadComplete", {
        id: event.id,
        name: event.name,
        filePath: event.filePath,
      });
      break;
    case "DownloadExists":
      sendEvent("downloadExists", {
        id: event.id,
        name: event.name,
        filePath: event.filePath,
        url: event.url,
      });
      break;
    case "DownloadError":
      sendEvent("downloadError", {
        id: event.id,
        name: event.name,
        msg: event.msg,
      });
      break;
    case "DownloadCancel":
      sendEvent("downloadCancel", { id: event.id, name: event.name });
      break;
  }
};

const computeInitialBounds = (): Electron.Rectangle => {
  try {
    const area = screen.getPrimaryDisplay().workArea;
    if (area.width > 0 && area.height > 0) {
      const width = Math.min(1280, Math.max(720, Math.floor(area.width * 0.9)));
      const height = Math.min(820, Math.max(560, Math.floor(area.height * 0.9)));
      return {
        width,
        height,
        x: Math.round(area.x + Math.max(0, (area.width - width) / 2)),
        y: Math.round(area.y + Math.max(0, (area.height - height) / 2)),
      };
    }
  } catch {
    // Fall back to default dimensions if screen metrics are unavailable.
  }
  return { x: 0, y: 0, width: 1280, height: 820 };
};

const isAllowedAppUrl = (targetUrl: string): boolean => {
  const devUrl = is.dev ? process.env["ELECTRON_RENDERER_URL"] : undefined;
  if (devUrl) {
    try {
      return new URL(targetUrl).origin === new URL(devUrl).origin;
    } catch {
      return false;
    }
  }
  return targetUrl.startsWith("file://");
};

const focusMainWindow = (): void => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
};

const runYtDlpAutoCheck = (): void => {
  if (!runtime) return;
  void runtime
    .runPromise(
      Effect.gen(function* () {
        const status = yield* BinarySetup.use((setup) => setup.getStatus);
        if (!status.ytDlp) return;
        yield* YtDlpService.use((ytdlp) => ytdlp.checkAndAutoUpdate());
      }),
    )
    .catch(() => undefined);
};

const createWindow = (): BrowserWindow => {
  const bounds = computeInitialBounds();
  const win = new BrowserWindow({
    title: "Grabbr",
    width: bounds.width,
    height: bounds.height,
    ...(bounds.x || bounds.y ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: 520,
    minHeight: 420,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform !== "darwin" ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: is.dev,
    },
  });

  if (process.platform !== "darwin") {
    win.removeMenu();
  }

  win.on("ready-to-show", () => {
    win.show();
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      void shell.openExternal(validateExternalHttpUrl(url));
    } catch {
      // Ignore disallowed URL schemes.
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isAllowedAppUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  win.webContents.on("did-finish-load", () => {
    if (!ytdlpAutoUpdateStarted) {
      ytdlpAutoUpdateStarted = true;
      ytdlpStartupTimer = setTimeout(() => {
        ytdlpStartupTimer = undefined;
        runYtDlpAutoCheck();
        ytdlpIntervalTimer = setInterval(runYtDlpAutoCheck, YTDLP_AUTO_UPDATE_INTERVAL_MS);
        ytdlpIntervalTimer.unref?.();
      }, YTDLP_AUTO_UPDATE_INITIAL_DELAY_MS);
      ytdlpStartupTimer.unref?.();
    }

    if (app.isPackaged && !autoUpdaterStarted && runtime) {
      autoUpdaterStarted = true;
      void runtime.runPromise(
        DesktopBridge.use((bridge) =>
          bridge.startAutoUpdater((status) => {
            sendEvent("updateStatus", status);
          }),
        ).pipe(Effect.catch((error) => Effect.logError("Auto-updater error", error))),
      );
    }
  });

  if (is.dev && process.env["ELECTRON_RENDERER_URL"]) {
    void win.loadURL(process.env["ELECTRON_RENDERER_URL"]);
  } else {
    void win.loadFile(join(__dirname, "../renderer/index.html"));
  }

  return win;
};

const shutdown = (): Promise<void> => {
  if (ytdlpStartupTimer) {
    clearTimeout(ytdlpStartupTimer);
    ytdlpStartupTimer = undefined;
  }
  if (ytdlpIntervalTimer) {
    clearInterval(ytdlpIntervalTimer);
    ytdlpIntervalTimer = undefined;
  }
  if (!shutdownPromise) {
    unregisterIpc?.();
    unregisterIpc = null;
    shutdownPromise = runtime ? runtime.dispose().catch(() => undefined) : Promise.resolve();
  }
  return shutdownPromise;
};

if (gotLock) {
  app.on("second-instance", () => {
    focusMainWindow();
  });

  void app.whenReady().then(async () => {
    electronApp.setAppUserModelId("com.grabbr.app");

    if (process.platform !== "darwin") {
      Menu.setApplicationMenu(null);
    }

    app.on("browser-window-created", (_, window) => {
      optimizer.watchWindowShortcuts(window);
    });

    const appRuntime = ManagedRuntime.make(AppLiveLayer);
    const bootExit = await appRuntime.runPromiseExit(Effect.void);
    if (Exit.isFailure(bootExit)) {
      console.error("Failed to initialize Grabbr runtime:", Cause.pretty(bootExit.cause));
      await appRuntime.dispose().catch(() => undefined);
      app.exit(1);
      return;
    }

    runtime = appRuntime;
    unregisterIpc = registerIpcHandlers(appRuntime);

    // Prune stale per-app FFmpeg copies in userData/bin once a valid shared/system/custom copy is active.
    appRuntime.runFork(BinarySetup.use((setup) => setup.cleanupLegacyFfmpeg).pipe(Effect.ignore));

    appRuntime.runFork(
      DownloadEvents.use((events) =>
        Stream.runForEach(events.subscribe, (event) =>
          Effect.sync(() => {
            forwardDownloadEvent(event);
          }),
        ),
      ),
    );

    appRuntime.runFork(
      BinarySetup.use((setup) =>
        Stream.runForEach(setup.subscribeProgress, (progress) =>
          Effect.sync(() => {
            sendEvent("binarySetupProgress", progress);
          }),
        ),
      ),
    );

    appRuntime.runFork(
      BinaryUpdateStateService.use((state) =>
        Stream.runForEach(state.subscribe, (updateState) =>
          Effect.sync(() => {
            sendEvent("binaryUpdateState", updateState);
          }),
        ),
      ),
    );

    mainWindow = createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createWindow();
      } else {
        focusMainWindow();
      }
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  nativeAutoUpdater.on("before-quit-for-update", () => {
    readyToQuit = true;
    void shutdown();
  });

  app.on("before-quit", (event) => {
    if (readyToQuit) return;
    event.preventDefault();
    void shutdown().finally(() => {
      readyToQuit = true;
      app.quit();
    });
  });
}
