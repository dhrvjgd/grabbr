import { downloads } from "#lib/downloads.svelte";
import { rpc } from "#lib/rpc";

export const registerDownloadListeners = (): (() => void) => {
  const unsubscribers = [
    rpc.on("downloadInit", (payload) => downloads.applyInit(payload)),
    rpc.on("downloadStart", (payload) => downloads.applyStart(payload)),
    rpc.on("downloadProgress", (payload) => downloads.applyProgress(payload)),
    rpc.on("downloadStage", (payload) => downloads.applyStage(payload)),
    rpc.on("downloadComplete", (payload) => downloads.applyComplete(payload)),
    rpc.on("downloadExists", (payload) => downloads.applyExists(payload)),
    rpc.on("downloadError", (payload) => downloads.applyError(payload)),
    rpc.on("downloadCancel", (payload) => downloads.applyCancel(payload)),
    rpc.on("downloadPaused", (payload) => downloads.applyPaused(payload)),
    rpc.on("downloadResumed", (payload) => downloads.applyResumed(payload)),
  ];

  return () => {
    for (const unsubscribe of unsubscribers) {
      unsubscribe();
    }
  };
};
