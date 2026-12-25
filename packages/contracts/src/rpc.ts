import type { PreferenceMap, Preferences } from "@grabbr/shared/preferences";
import { Schema } from "effect";

export const StartDownloadParamsSchema = Schema.Struct({
  url: Schema.String,
  overwrite: Schema.optional(Schema.Boolean),
  saveAsPath: Schema.optional(Schema.String),
});
export type StartDownloadParams = typeof StartDownloadParamsSchema.Type;

export const CancelDownloadParamsSchema = Schema.Struct({
  id: Schema.String,
});
export type CancelDownloadParams = typeof CancelDownloadParamsSchema.Type;

export const SelectFileParamsSchema = Schema.Struct({
  extensions: Schema.optional(Schema.Array(Schema.String)),
});
export type SelectFileParams = typeof SelectFileParamsSchema.Type;

export const ShowItemInFolderParamsSchema = Schema.Struct({
  filePath: Schema.String,
});
export type ShowItemInFolderParams = typeof ShowItemInFolderParamsSchema.Type;

export const OpenExternalUrlParamsSchema = Schema.Struct({
  url: Schema.String,
});
export type OpenExternalUrlParams = typeof OpenExternalUrlParamsSchema.Type;

export const SetPreferenceParamsSchema = Schema.Struct({
  key: Schema.String,
  value: Schema.Unknown,
});

export const BinariesStatusSchema = Schema.Struct({
  ffmpeg: Schema.Boolean,
  ytDlp: Schema.Boolean,
  ffmpegVersion: Schema.optional(Schema.String),
  ytDlpVersion: Schema.optional(Schema.String),
  ffmpegOutdated: Schema.optional(Schema.Boolean),
  ytDlpOutdated: Schema.optional(Schema.Boolean),
  ffmpegMinVersion: Schema.optional(Schema.String),
  ytDlpMinVersion: Schema.optional(Schema.String),
  ffmpegSource: Schema.optional(Schema.Literals(["managed", "system", "custom"])),
  ffmpegPath: Schema.optional(Schema.String),
  ffprobePath: Schema.optional(Schema.String),
  ytDlpSource: Schema.optional(Schema.Literals(["managed", "system"])),
  managedBinariesSizeBytes: Schema.optional(Schema.Number),
});
export type BinariesStatus = typeof BinariesStatusSchema.Type;

export const SetupFfmpegParamsSchema = Schema.Struct({
  targetDir: Schema.optional(Schema.String),
});
export type SetupFfmpegParams = typeof SetupFfmpegParamsSchema.Type;

export const PickFfmpegDirParamsSchema = Schema.Struct({
  startingFolder: Schema.optional(Schema.String),
});
export type PickFfmpegDirParams = typeof PickFfmpegDirParamsSchema.Type;

export type PickExistingFfmpegResult =
  | { readonly cancelled: true }
  | { readonly cancelled: false; readonly status: BinariesStatus; readonly error?: string };

export const BinaryUpdateStateSchema = Schema.Struct({
  ytDlp: Schema.Literals(["idle", "checking", "updating"]),
  ffmpeg: Schema.Literals(["idle", "updating"]),
});
export type BinaryUpdateState = typeof BinaryUpdateStateSchema.Type;

export const BinarySetupProgressPayloadSchema = Schema.Struct({
  binary: Schema.Literals(["ffmpeg", "yt-dlp"]),
  phase: Schema.Literals(["downloading", "installing"]),
  downloadedBytes: Schema.Number,
  totalBytes: Schema.optional(Schema.Number),
});
export type BinarySetupProgressPayload = typeof BinarySetupProgressPayloadSchema.Type;

export const YtdlpUpdateResultSchema = Schema.Struct({
  alreadyLatest: Schema.Boolean,
  version: Schema.String,
});
export type YtdlpUpdateResult = typeof YtdlpUpdateResultSchema.Type;

export const FfmpegUpdateResultSchema = Schema.Struct({
  version: Schema.String,
});
export type FfmpegUpdateResult = typeof FfmpegUpdateResultSchema.Type;

export const DownloadInitPayloadSchema = Schema.Struct({
  id: Schema.String,
  url: Schema.String,
});
export type DownloadInitPayload = typeof DownloadInitPayloadSchema.Type;

export const DownloadStartPayloadSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  thumbnail: Schema.optional(Schema.String),
  duration: Schema.optional(Schema.Number),
  totalBytes: Schema.optional(Schema.Number),
});
export type DownloadStartPayload = typeof DownloadStartPayloadSchema.Type;

export const DownloadProgressPayloadSchema = Schema.Struct({
  id: Schema.String,
  downloadedBytes: Schema.Number,
  totalBytesEstimate: Schema.optional(Schema.Number),
  speed: Schema.optional(Schema.Number),
  eta: Schema.optional(Schema.Number),
});
export type DownloadProgressPayload = typeof DownloadProgressPayloadSchema.Type;

export const DownloadStagePayloadSchema = Schema.Struct({
  id: Schema.String,
  stage: Schema.String,
  percent: Schema.optional(Schema.Number),
});
export type DownloadStagePayload = typeof DownloadStagePayloadSchema.Type;

export const DownloadPausedPayloadSchema = Schema.Struct({
  id: Schema.String,
});
export type DownloadPausedPayload = typeof DownloadPausedPayloadSchema.Type;

export const DownloadResumedPayloadSchema = Schema.Struct({
  id: Schema.String,
});
export type DownloadResumedPayload = typeof DownloadResumedPayloadSchema.Type;

export const DownloadCompletePayloadSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  filePath: Schema.String,
});
export type DownloadCompletePayload = typeof DownloadCompletePayloadSchema.Type;

export const DownloadExistsPayloadSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  filePath: Schema.String,
  url: Schema.String,
});
export type DownloadExistsPayload = typeof DownloadExistsPayloadSchema.Type;

export const DownloadErrorPayloadSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  msg: Schema.String,
});
export type DownloadErrorPayload = typeof DownloadErrorPayloadSchema.Type;

export const DownloadCancelPayloadSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});
export type DownloadCancelPayload = typeof DownloadCancelPayloadSchema.Type;

export type UpdateStatus = "update-available" | "download-complete" | "error";

export interface AppRequests {
  applyUpdate: {
    params: void;
    response: void;
  };

  startDownload: {
    params: StartDownloadParams;
    response: string;
  };
  cancelDownload: {
    params: CancelDownloadParams;
    response: void;
  };
  pauseDownload: {
    params: CancelDownloadParams;
    response: void;
  };
  resumeDownload: {
    params: CancelDownloadParams;
    response: void;
  };

  selectFolder: {
    params: void;
    response: string | null;
  };
  selectFile: {
    params: SelectFileParams;
    response: string | null;
  };
  showItemInFolder: {
    params: ShowItemInFolderParams;
    response: void;
  };
  openExternalUrl: {
    params: OpenExternalUrlParams;
    response: void;
  };

  getPreferences: {
    params: void;
    response: Preferences;
  };
  setPreference: {
    params: {
      key: keyof PreferenceMap;
      value: PreferenceMap[keyof PreferenceMap];
    };
    response: void;
  };
  clearPreferences: {
    params: void;
    response: void;
  };

  ytdlpUpdate: {
    params: void;
    response: YtdlpUpdateResult;
  };
  ytdlpVersion: {
    params: void;
    response: string;
  };
  ffmpegUpdate: {
    params: SetupFfmpegParams | undefined;
    response: FfmpegUpdateResult;
  };
  ffmpegVersion: {
    params: void;
    response: string;
  };
  pickFfmpegInstallDir: {
    params: PickFfmpegDirParams | undefined;
    response: string | null;
  };
  pickExistingFfmpeg: {
    params: PickFfmpegDirParams | undefined;
    response: PickExistingFfmpegResult;
  };
  removeDownloadedBinaries: {
    params: void;
    response: BinariesStatus;
  };
  getBinaryUpdateState: {
    params: void;
    response: BinaryUpdateState;
  };

  getBinariesStatus: {
    params: void;
    response: BinariesStatus;
  };
  setupFfmpeg: {
    params: SetupFfmpegParams | undefined;
    response: void;
  };
  setupYtdlp: {
    params: void;
    response: void;
  };
}

export interface AppEvents {
  updateStatus: UpdateStatus;

  binarySetupProgress: BinarySetupProgressPayload;
  binaryUpdateState: BinaryUpdateState;

  downloadInit: DownloadInitPayload;
  downloadStart: DownloadStartPayload;
  downloadProgress: DownloadProgressPayload;
  downloadStage: DownloadStagePayload;
  downloadPaused: DownloadPausedPayload;
  downloadResumed: DownloadResumedPayload;
  downloadComplete: DownloadCompletePayload;
  downloadExists: DownloadExistsPayload;
  downloadError: DownloadErrorPayload;
  downloadCancel: DownloadCancelPayload;
}

export { EVENT_NAMES, eventChannel, REQUEST_NAMES, requestChannel } from "./channels";
export type { EventName, RequestName } from "./channels";

export type AppRequestClient = {
  readonly [K in keyof AppRequests]: AppRequests[K]["params"] extends void
    ? () => Promise<AppRequests[K]["response"]>
    : (params: AppRequests[K]["params"]) => Promise<AppRequests[K]["response"]>;
};

export interface DesktopApi {
  readonly request: AppRequestClient;
  readonly on: <K extends keyof AppEvents>(
    event: K,
    listener: (payload: AppEvents[K]) => void,
  ) => () => void;
}
