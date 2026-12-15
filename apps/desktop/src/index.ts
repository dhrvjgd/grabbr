import { Cause, Effect, Exit, ManagedRuntime, Option, Stream } from "effect";
import Electrobun, { BrowserWindow } from "electrobun/main";

import { SingleInstanceError } from "./errors.ts";
import { applyWindowsWindowIcon } from "./lib/windows-icon.ts";
import { createAppRpc } from "./rpc/index.ts";
import { AppLiveLayer } from "./runtime.ts";
import { BinarySetup } from "./services/BinarySetup.ts";
import { DesktopBridge } from "./services/DesktopBridge.ts";
import { type DownloadEvent, DownloadEvents } from "./services/DownloadEvents.ts";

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

export const mainWindow = new BrowserWindow({
  title: "Grabbr",
  url: channel === "dev" ? "http://localhost:5173" : "views://main/index.html",
  rpc,
  frame: {
    width: 1280,
    height: 820,
    x: 120,
    y: 120,
  },
  styleMask: {
    Resizable: false,
  },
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

let disposing = false;
const shutdown = (): void => {
  if (disposing) return;
  disposing = true;
  void runtime.dispose();
};

Electrobun.events.on("before-quit", shutdown);
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

console.log("Grabbr Started!");
