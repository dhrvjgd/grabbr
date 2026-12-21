import { Cause, Effect, Exit, ManagedRuntime, Option, Stream } from "effect";
import Electrobun, { BrowserWindow, Screen } from "electrobun/main";

import { SingleInstanceError } from "./errors.ts";
import { applyWindowsWindowIcon } from "./lib/windows-icon.ts";
import { createAppRpc } from "./rpc/index.ts";
import { AppLiveLayer } from "./runtime.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { BinaryUpdateStateService } from "./services/BinaryUpdateState.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { type DownloadEvent, DownloadEvents } from "./services/DownloadEvents.ts";
import { setSingleInstanceFocusHandler } from "./services/SingleInstance.ts";
import { YtDlpService } from "./services/YtDlpService.ts";

process.title = "Grabbr";

const runtime = ManagedRuntime.make(AppLiveLayer);

const bootExit = await runtime.runPromiseExit(Effect.void);
if (Exit.isFailure(bootExit)) {
  const errOpt = Cause.findErrorOption(bootExit.cause);
  if (Option.isSome(errOpt) && errOpt.value instanceof SingleInstanceError) {
    await runtime.dispose().catch(() => undefined);
    process.exit(0);
  }
  console.error("Failed to initialize Grabbr runtime:", Cause.pretty(bootExit.cause));
  await runtime.dispose().catch(() => undefined);
  process.exit(1);
}

const rpc = createAppRpc(runtime);
const channel = await runtime.runPromise(
  DesktopBridge.use((bridge) => bridge.getLocalChannel).pipe(
    Effect.catch(() => Effect.succeed("dev")),
  ),
);

const computeInitialFrame = (): { x?: number; y?: number; width: number; height: number } => {
  try {
    const display = Screen.getPrimaryDisplay();
    const area =
      display.workArea.width > 0 && display.workArea.height > 0 ? display.workArea : display.bounds;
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
    // Fallback to centered defaults if Screen API is unavailable.
  }
  return { width: 1280, height: 820 };
};

export const mainWindow = new BrowserWindow({
  title: "Grabbr",
  url: channel === "dev" ? "http://localhost:5173" : "views://main/index.html",
  rpc,
  frame: computeInitialFrame(),
  styleMask: {
    Resizable: true,
  },
});

setSingleInstanceFocusHandler(() => {
  try {
    if (mainWindow.isMinimized()) {
      mainWindow.unminimize();
    }
    mainWindow.show();
    mainWindow.activate();
  } catch {
    // Ignore if window is already closing.
  }
});

void applyWindowsWindowIcon(mainWindow.ptr);

const forwardDownloadEvent = (event: DownloadEvent): void => {
  const webviewRpc = mainWindow.webview.rpc;
  if (!webviewRpc) return;

  switch (event._tag) {
    case "DownloadInit":
      webviewRpc.send("downloadInit", { id: event.id, url: event.url });
      break;
    case "DownloadStart":
      webviewRpc.send("downloadStart", {
        id: event.id,
        name: event.name,
        thumbnail: event.thumbnail,
        duration: event.duration,
        totalBytes: event.totalBytes,
      });
      break;
    case "DownloadProgress":
      webviewRpc.send("downloadProgress", {
        id: event.id,
        downloadedBytes: event.downloadedBytes,
        totalBytesEstimate: event.totalBytesEstimate,
        speed: event.speed,
        eta: event.eta,
      });
      break;
    case "DownloadStage":
      webviewRpc.send("downloadStage", { id: event.id, stage: event.stage });
      break;
    case "DownloadPaused":
      webviewRpc.send("downloadPaused", { id: event.id });
      break;
    case "DownloadResumed":
      webviewRpc.send("downloadResumed", { id: event.id });
      break;
    case "DownloadComplete":
      webviewRpc.send("downloadComplete", {
        id: event.id,
        name: event.name,
        filePath: event.filePath,
      });
      break;
    case "DownloadError":
      webviewRpc.send("downloadError", {
        id: event.id,
        name: event.name,
        msg: event.msg,
      });
      break;
    case "DownloadCancel":
      webviewRpc.send("downloadCancel", { id: event.id, name: event.name });
      break;
  }
};

runtime.runFork(
  DownloadEvents.use((events) =>
    Stream.runForEach(events.subscribe, (event) =>
      Effect.sync(() => {
        forwardDownloadEvent(event);
      }),
    ),
  ),
);

runtime.runFork(
  BinarySetup.use((setup) =>
    Stream.runForEach(setup.subscribeProgress, (progress) =>
      Effect.sync(() => {
        mainWindow.webview.rpc?.send("binarySetupProgress", progress);
      }),
    ),
  ),
);

runtime.runFork(
  BinaryUpdateStateService.use((state) =>
    Stream.runForEach(state.subscribe, (updateState) =>
      Effect.sync(() => {
        mainWindow.webview.rpc?.send("binaryUpdateState", updateState);
      }),
    ),
  ),
);

const YTDLP_AUTO_UPDATE_INITIAL_DELAY_MS = 5_000;
const YTDLP_AUTO_UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
let ytdlpAutoUpdateStarted = false;
let ytdlpStartupTimer: ReturnType<typeof setTimeout> | undefined;
let ytdlpIntervalTimer: ReturnType<typeof setInterval> | undefined;

const runYtDlpAutoCheck = (): void => {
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

mainWindow.webview.on("dom-ready", () => {
  if (ytdlpAutoUpdateStarted) return;
  ytdlpAutoUpdateStarted = true;
  ytdlpStartupTimer = setTimeout(() => {
    ytdlpStartupTimer = undefined;
    runYtDlpAutoCheck();
    ytdlpIntervalTimer = setInterval(runYtDlpAutoCheck, YTDLP_AUTO_UPDATE_INTERVAL_MS);
    ytdlpIntervalTimer.unref?.();
  }, YTDLP_AUTO_UPDATE_INITIAL_DELAY_MS);
  ytdlpStartupTimer.unref?.();
});

if (channel !== "dev") {
  let autoUpdaterStarted = false;
  mainWindow.webview.on("dom-ready", () => {
    if (autoUpdaterStarted) return;
    autoUpdaterStarted = true;
    void runtime.runPromise(
      DesktopBridge.use((bridge) =>
        bridge.startAutoUpdater((status) => {
          mainWindow.webview.rpc?.send("updateStatus", status);
        }),
      ).pipe(Effect.catch((error) => Effect.logError("Auto-updater error", error))),
    );
  });
}

let disposePromise: Promise<void> | null = null;
const shutdown = (): Promise<void> => {
  if (ytdlpStartupTimer) {
    clearTimeout(ytdlpStartupTimer);
    ytdlpStartupTimer = undefined;
  }
  if (ytdlpIntervalTimer) {
    clearInterval(ytdlpIntervalTimer);
    ytdlpIntervalTimer = undefined;
  }
  if (!disposePromise) {
    setSingleInstanceFocusHandler(null);
    disposePromise = runtime.dispose().catch(() => undefined);
  }
  return disposePromise;
};

Electrobun.events.on("before-quit", () => {
  void shutdown();
});
process.once("SIGINT", () => {
  void shutdown().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
  void shutdown().finally(() => process.exit(0));
});

console.log("Grabbr Started!");
