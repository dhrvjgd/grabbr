export const REQUEST_NAMES = [
  "applyUpdate",
  "checkAppUpdate",
  "getUpdateStatus",
  "startDownload",
  "probeUrl",
  "cancelDownload",
  "pauseDownload",
  "resumeDownload",
  "selectFolder",
  "selectFile",
  "openFile",
  "showItemInFolder",
  "openExternalUrl",
  "getPreferences",
  "setPreferences",
  "clearPreferences",
  "resetDownloadArchive",
  "previewCommand",
  "ytdlpUpdate",
  "ytdlpVersion",
  "ffmpegUpdate",
  "ffmpegVersion",
  "pickFfmpegInstallDir",
  "pickExistingFfmpeg",
  "removeDownloadedBinaries",
  "getBinaryUpdateState",
  "getBinariesStatus",
  "setupFfmpeg",
  "setupYtdlp",
] as const;

export type RequestName = (typeof REQUEST_NAMES)[number];

export const EVENT_NAMES = [
  "updateStatus",
  "binarySetupProgress",
  "binaryUpdateState",
  "encodersChanged",
  "downloadInit",
  "downloadStart",
  "downloadProgress",
  "downloadStage",
  "downloadPaused",
  "downloadResumed",
  "downloadComplete",
  "downloadExists",
  "downloadError",
  "downloadCancel",
] as const;

export type EventName = (typeof EVENT_NAMES)[number];

export const requestChannel = <K extends RequestName>(name: K): `grabbr:request:${K}` =>
  `grabbr:request:${name}`;

export const eventChannel = <K extends EventName>(name: K): `grabbr:event:${K}` =>
  `grabbr:event:${name}`;
