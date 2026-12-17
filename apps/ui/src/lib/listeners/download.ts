import type {
  DownloadCancelPayload,
  DownloadCompletePayload,
  DownloadErrorPayload,
  DownloadInitPayload,
  DownloadPausedPayload,
  DownloadProgressPayload,
  DownloadResumedPayload,
  DownloadStagePayload,
  DownloadStartPayload,
} from "@grabbr/contracts/rpc";

import { downloads } from "#lib/downloads.svelte";
import { rpc } from "#lib/rpc";

export const registerDownloadListeners = (): (() => void) => {
  const onInit = (payload: DownloadInitPayload) => downloads.applyInit(payload);
  const onStart = (payload: DownloadStartPayload) => downloads.applyStart(payload);
  const onProgress = (payload: DownloadProgressPayload) => downloads.applyProgress(payload);
  const onStage = (payload: DownloadStagePayload) => downloads.applyStage(payload);
  const onComplete = (payload: DownloadCompletePayload) => downloads.applyComplete(payload);
  const onError = (payload: DownloadErrorPayload) => downloads.applyError(payload);
  const onCancel = (payload: DownloadCancelPayload) => downloads.applyCancel(payload);
  const onPaused = (payload: DownloadPausedPayload) => downloads.applyPaused(payload);
  const onResumed = (payload: DownloadResumedPayload) => downloads.applyResumed(payload);

  rpc.addMessageListener("downloadInit", onInit);
  rpc.addMessageListener("downloadStart", onStart);
  rpc.addMessageListener("downloadProgress", onProgress);
  rpc.addMessageListener("downloadStage", onStage);
  rpc.addMessageListener("downloadComplete", onComplete);
  rpc.addMessageListener("downloadError", onError);
  rpc.addMessageListener("downloadCancel", onCancel);
  rpc.addMessageListener("downloadPaused", onPaused);
  rpc.addMessageListener("downloadResumed", onResumed);

  return () => {
    rpc.removeMessageListener("downloadInit", onInit);
    rpc.removeMessageListener("downloadStart", onStart);
    rpc.removeMessageListener("downloadProgress", onProgress);
    rpc.removeMessageListener("downloadStage", onStage);
    rpc.removeMessageListener("downloadComplete", onComplete);
    rpc.removeMessageListener("downloadError", onError);
    rpc.removeMessageListener("downloadCancel", onCancel);
    rpc.removeMessageListener("downloadPaused", onPaused);
    rpc.removeMessageListener("downloadResumed", onResumed);
  };
};
