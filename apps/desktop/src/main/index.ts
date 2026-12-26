import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { electronApp, is, optimizer } from "@electron-toolkit/utils";
import { type AppEvents, eventChannel, type UpdateStatusPayload } from "@grabbr/contracts/rpc";
import { validateExternalHttpUrl } from "@grabbr/shared/url";
import { Cause, Effect, Exit, ManagedRuntime, Stream } from "effect";
import {
  app,
  autoUpdater as nativeAutoUpdater,
  BrowserWindow,
  Menu,
  nativeTheme,
  screen,
  session,
  shell,
} from "electron";

import icon from "../../resources/icon.png?asset";
import { registerIpcHandlers } from "./ipc.ts";
import { AppLiveLayer } from "./runtime.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { BinaryUpdateStateService } from "./services/BinaryUpdateState.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { type DownloadEvent, DownloadEvents } from "./services/DownloadEvents.ts";
import { DownloadManager } from "./services/DownloadManager.ts";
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
let lastUpdateStatus: UpdateStatusPayload | null = null;
let shutdownPromise: Promise<void> | null = null;
let readyToQuit = false;
const activeProgressById = new Map<string, number>();

const YTDLP_AUTO_UPDATE_INITIAL_DELAY_MS = 5_000;
const YTDLP_AUTO_UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

const sendEvent = <K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send(eventChannel(event), payload);
};

const syncTaskbarProgress = (): void => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (activeProgressById.size === 0) {
    mainWindow.setProgressBar(-1);
    return;
  }
  const values = [...activeProgressById.values()];
  const known = values.filter((v) => v >= 0);
  if (known.length === 0) {
    mainWindow.setProgressBar(2, { mode: "indeterminate" });
    return;
  }
  const avg = known.reduce((sum, v) => sum + v, 0) / known.length;
  mainWindow.setProgressBar(Math.min(1, Math.max(0.02, avg)));
};

const forwardDownloadEvent = (event: DownloadEvent): void => {
  switch (event._tag) {
    case "DownloadInit":
      activeProgressById.set(event.id, -1);
      syncTaskbarProgress();
      sendEvent("downloadInit", { id: event.id, url: event.url, source: event.source });
      break;
    case "DownloadStart":
      sendEvent("downloadStart", {
        id: event.id,
        name: event.name,
        thumbnail: event.thumbnail,
        duration: event.duration,
        totalBytes: event.totalBytes,
        source: event.source,
        isPlaylist: event.isPlaylist,
        playlistIndex: event.playlistIndex,
        playlistCount: event.playlistCount,
      });
      break;
    case "DownloadProgress": {
      if (event.totalBytesEstimate && event.totalBytesEstimate > 0) {
        activeProgressById.set(event.id, event.downloadedBytes / event.totalBytesEstimate);
      } else {
        activeProgressById.set(event.id, -1);
      }
      syncTaskbarProgress();
      sendEvent("downloadProgress", {
        id: event.id,
        downloadedBytes: event.downloadedBytes,
        totalBytesEstimate: event.totalBytesEstimate,
        speed: event.speed,
        eta: event.eta,
        playlistIndex: event.playlistIndex,
        playlistCount: event.playlistCount,
      });
      break;
    }
    case "DownloadStage":
      if (event.percent !== undefined) {
        activeProgressById.set(event.id, event.percent / 100);
        syncTaskbarProgress();
      }
      sendEvent("downloadStage", { id: event.id, stage: event.stage, percent: event.percent });
      break;
    case "DownloadPaused":
      activeProgressById.delete(event.id);
      syncTaskbarProgress();
      sendEvent("downloadPaused", { id: event.id });
      break;
    case "DownloadResumed":
      activeProgressById.set(event.id, -1);
      syncTaskbarProgress();
      sendEvent("downloadResumed", { id: event.id });
      break;
    case "DownloadComplete":
      activeProgressById.delete(event.id);
      syncTaskbarProgress();
      sendEvent("downloadComplete", {
        id: event.id,
        name: event.name,
        filePath: event.filePath,
        playlistCount: event.playlistCount,
      });
      break;
    case "DownloadExists":
      activeProgressById.delete(event.id);
      syncTaskbarProgress();
      sendEvent("downloadExists", {
        id: event.id,
        name: event.name,
        filePath: event.filePath,
        url: event.url,
      });
      break;
    case "DownloadError":
      activeProgressById.delete(event.id);
      syncTaskbarProgress();
      sendEvent("downloadError", {
        id: event.id,
        name: event.name,
        msg: event.msg,
      });
      break;
    case "DownloadCancel":
      activeProgressById.delete(event.id);
      syncTaskbarProgress();
      sendEvent("downloadCancel", { id: event.id, name: event.name });
      break;
  }
};

const getWindowStatePath = (): string => join(app.getPath("userData"), "window-state.json");

const loadSavedBounds = (): (Electron.Rectangle & { maximized?: boolean }) | null => {
  try {
    const raw = JSON.parse(readFileSync(getWindowStatePath(), "utf8")) as {
      x?: unknown;
      y?: unknown;
      width?: unknown;
      height?: unknown;
      maximized?: unknown;
    };
    if (
      typeof raw.width !== "number" ||
      typeof raw.height !== "number" ||
      typeof raw.x !== "number" ||
      typeof raw.y !== "number"
    ) {
      return null;
    }
    const candidate: Electron.Rectangle = {
      x: raw.x,
      y: raw.y,
      width: Math.max(520, raw.width),
      height: Math.max(420, raw.height),
    };
    const visible = screen.getAllDisplays().some((display) => {
      const a = display.workArea;
      return (
        candidate.x < a.x + a.width - 80 &&
        candidate.x + candidate.width > a.x + 80 &&
        candidate.y < a.y + a.height - 80 &&
        candidate.y + candidate.height > a.y
      );
    });
    if (!visible) return null;
    return { ...candidate, maximized: raw.maximized === true };
  } catch {
    return null;
  }
};

const saveWindowBounds = (win: BrowserWindow): void => {
  if (win.isDestroyed()) return;
  try {
    const bounds = win.getNormalBounds();
    writeFileSync(
      getWindowStatePath(),
      JSON.stringify({ ...bounds, maximized: win.isMaximized() }),
      "utf8",
    );
  } catch {
    // Non-fatal state write failure.
  }
};

const computeInitialBounds = (): Electron.Rectangle & { maximized?: boolean } => {
  const saved = loadSavedBounds();
  if (saved) return saved;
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
  try {
    const parsed = new URL(targetUrl);
    if (devUrl) {
      return parsed.origin === new URL(devUrl).origin;
    }
    const allowed = pathToFileURL(join(__dirname, "../renderer/index.html"));
    return parsed.protocol === "file:" && parsed.pathname === allowed.pathname;
  } catch {
    return false;
  }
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
        const version = yield* YtDlpService.use((ytdlp) => ytdlp.getVersion).pipe(Effect.option);
        if (version._tag === "None") return;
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
    x: bounds.x,
    y: bounds.y,
    minWidth: 520,
    minHeight: 420,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0a0a0a" : "#ffffff",
    ...(process.platform !== "darwin" ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: is.dev,
    },
  });

  if (bounds.maximized) {
    win.maximize();
  }

  if (process.platform !== "darwin") {
    win.removeMenu();
  }

  win.on("ready-to-show", () => {
    win.show();
  });

  win.on("close", () => {
    saveWindowBounds(win);
  });

  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      void shell.openExternal(validateExternalHttpUrl(url)).catch(() => undefined);
    } catch {
      // Ignore disallowed URL schemes.
    }
    return { action: "deny" };
  });

  win.webContents.on("context-menu", (_event, params) => {
    const template: Electron.MenuItemConstructorOptions[] = [];
    if (params.isEditable) {
      template.push(
        { role: "cut", enabled: params.editFlags.canCut },
        { role: "copy", enabled: params.editFlags.canCopy },
        { role: "paste", enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll", enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText.trim().length > 0) {
      template.push({ role: "copy", enabled: params.editFlags.canCopy });
    }
    if (template.length > 0) {
      Menu.buildFromTemplate(template).popup({ window: win });
    }
  });

  win.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isAllowedAppUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  win.webContents.on("will-redirect", (event, targetUrl) => {
    if (!isAllowedAppUrl(targetUrl)) {
      event.preventDefault();
    }
  });

  win.webContents.on("did-finish-load", () => {
    if (lastUpdateStatus) {
      sendEvent("updateStatus", lastUpdateStatus);
    }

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
            lastUpdateStatus = status;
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
    const dispose = runtime ? runtime.dispose().catch(() => undefined) : Promise.resolve();
    shutdownPromise = Promise.race([
      dispose,
      new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS)),
    ]);
  }
  return shutdownPromise;
};

if (gotLock) {
  app.on("second-instance", () => {
    focusMainWindow();
  });

  void app
    .whenReady()
    .then(async () => {
      electronApp.setAppUserModelId("com.grabbr.app");

      const ALLOWED_PERMISSIONS = new Set(["clipboard-read", "clipboard-sanitized-write"]);
      session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
        callback(ALLOWED_PERMISSIONS.has(permission) && isAllowedAppUrl(wc?.getURL() ?? ""));
      });
      session.defaultSession.setPermissionCheckHandler(
        (wc, permission) =>
          ALLOWED_PERMISSIONS.has(permission) && isAllowedAppUrl(wc?.getURL() ?? ""),
      );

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
      unregisterIpc = registerIpcHandlers(appRuntime, {
        getLastUpdateStatus: () => lastUpdateStatus,
      });

      // Prune stale per-app FFmpeg copies in userData/bin once a valid shared/system/custom copy is active.
      appRuntime.runFork(BinarySetup.use((setup) => setup.cleanupLegacyFfmpeg).pipe(Effect.ignore));

      // Remove leftover per-job temp staging folders from prior crashes or force quits.
      appRuntime.runFork(
        DownloadManager.use((manager) => manager.cleanupStaleStaging).pipe(Effect.ignore),
      );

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
    })
    .catch((error) => {
      console.error("Fatal error starting Grabbr:", error);
      app.exit(1);
    });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });

  nativeAutoUpdater.on("before-quit-for-update", () => {
    void shutdown().finally(() => {
      readyToQuit = true;
    });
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
