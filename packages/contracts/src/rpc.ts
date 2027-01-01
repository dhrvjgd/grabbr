import {
  MediaTypeSchema,
  type Preferences,
  type PreferenceUpdate,
} from "@grabbr/shared/preferences";
import {
  AudioFormatSchema,
  AudioQualitySchema,
  FilenameSeparatorSchema,
  FilenameTokenSchema,
  VideoMergeOutputFormatSchema,
} from "@grabbr/shared/ytdlp";
import { Schema } from "effect";

import type { EventName, RequestName } from "./channels";

export const SubtitleModeSchema = Schema.Literals(["off", "embed", "save", "embed_save"]);
export type SubtitleMode = typeof SubtitleModeSchema.Type;

export const ConvertSubsFormatSchema = Schema.Literals(["ass", "lrc", "srt", "vtt"]);
export type ConvertSubsFormat = typeof ConvertSubsFormatSchema.Type;

export const SponsorBlockOverrideModeSchema = Schema.Literals([
  "default",
  "off",
  "mark_all",
  "remove_all",
]);
export type SponsorBlockOverrideMode = typeof SponsorBlockOverrideModeSchema.Type;

export const DownloadOverridesSchema = Schema.Struct({
  type: Schema.optional(MediaTypeSchema),
  videoFormat: Schema.optional(Schema.String),
  mergeOutputFormat: Schema.optional(VideoMergeOutputFormatSchema),
  audioFormat: Schema.optional(AudioFormatSchema),
  audioQuality: Schema.optional(AudioQualitySchema),
  audioLang: Schema.optional(Schema.NullOr(Schema.String)),
  subtitleMode: Schema.optional(SubtitleModeSchema),
  writeSubs: Schema.optional(Schema.Boolean),
  subLangs: Schema.optional(Schema.NullOr(Schema.String)),
  writeAutoSubs: Schema.optional(Schema.Boolean),
  convertSubs: Schema.optional(Schema.NullOr(ConvertSubsFormatSchema)),
  clipStart: Schema.optional(Schema.NullOr(Schema.String)),
  clipEnd: Schema.optional(Schema.NullOr(Schema.String)),
  forceKeyframesAtCuts: Schema.optional(Schema.Boolean),
  liveFromStart: Schema.optional(Schema.Boolean),
  playlistFolder: Schema.optional(Schema.Boolean),
  playlistReverse: Schema.optional(Schema.Boolean),
  filenameTokens: Schema.optional(Schema.Array(FilenameTokenSchema)),
  filenameSeparator: Schema.optional(FilenameSeparatorSchema),
  embedChapters: Schema.optional(Schema.Boolean),
  splitChapters: Schema.optional(Schema.Boolean),
  removeChapters: Schema.optional(Schema.NullOr(Schema.String)),
  sponsorblockMode: Schema.optional(SponsorBlockOverrideModeSchema),
  exactFormat: Schema.optional(Schema.NullOr(Schema.String)),
  audioMultistreams: Schema.optional(Schema.Boolean),
  videoMultistreams: Schema.optional(Schema.Boolean),
});
export type DownloadOverrides = typeof DownloadOverridesSchema.Type;

export const StartDownloadParamsSchema = Schema.Struct({
  url: Schema.String,
  overwrite: Schema.optional(Schema.Boolean),
  saveAsPath: Schema.optional(Schema.String),
  playlistItems: Schema.optional(Schema.String),
  overrides: Schema.optional(DownloadOverridesSchema),
});
export type StartDownloadParams = typeof StartDownloadParamsSchema.Type;

export const ProbeUrlParamsSchema = Schema.Struct({
  url: Schema.String,
  playlistStart: Schema.optional(Schema.Number),
  playlistEnd: Schema.optional(Schema.Number),
});
export type ProbeUrlParams = typeof ProbeUrlParamsSchema.Type;

export interface MediaProbeLanguageOption {
  readonly code: string;
  readonly label?: string;
}

export interface MediaProbeFormatOption {
  readonly formatId: string;
  readonly ext: string;
  readonly kind: "video" | "audio" | "muxed";
  readonly height?: number;
  readonly width?: number;
  readonly fps?: number;
  readonly vcodec?: string;
  readonly acodec?: string;
  readonly tbr?: number;
  readonly filesize?: number;
  readonly language?: string;
  readonly label: string;
}

export interface MediaProbeEntry {
  readonly index: number;
  readonly id?: string;
  readonly title: string;
  readonly duration?: number;
  readonly url?: string;
  readonly thumbnail?: string;
}

export interface MediaProbeResult {
  readonly url: string;
  readonly source: string;
  readonly title: string;
  readonly thumbnail?: string;
  readonly duration?: number;
  readonly isPlaylist: boolean;
  readonly isLive?: boolean;
  readonly entryCount?: number;
  readonly hasMoreEntries?: boolean;
  readonly nextPlaylistStart?: number;
  readonly entries?: ReadonlyArray<MediaProbeEntry>;
  readonly availableHeights?: ReadonlyArray<number>;
  readonly audioLanguages?: ReadonlyArray<MediaProbeLanguageOption>;
  readonly subtitleLanguages?: ReadonlyArray<MediaProbeLanguageOption>;
  readonly autoSubtitleLanguages?: ReadonlyArray<MediaProbeLanguageOption>;
  readonly formats?: ReadonlyArray<MediaProbeFormatOption>;
}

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

export const PreviewCommandParamsSchema = Schema.Struct({
  url: Schema.String,
});
export type PreviewCommandParams = typeof PreviewCommandParamsSchema.Type;

export const SetPreferencesParamsSchema = Schema.Array(
  Schema.Struct({
    key: Schema.String,
    value: Schema.Unknown,
  }),
);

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
  hdrTonemapFilter: Schema.optional(Schema.Literals(["zscale", "none"])),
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
  ffmpeg: Schema.Literals(["idle", "updating", "removing"]),
});
export type BinaryUpdateState = typeof BinaryUpdateStateSchema.Type;

export const BinarySetupProgressPayloadSchema = Schema.Struct({
  binary: Schema.Literals(["ffmpeg", "yt-dlp"]),
  phase: Schema.Literals(["downloading", "installing"]),
  downloadedBytes: Schema.Number,
  totalBytes: Schema.optional(Schema.Number),
  message: Schema.optional(Schema.String),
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
  source: Schema.optional(Schema.String),
});
export type DownloadInitPayload = typeof DownloadInitPayloadSchema.Type;

export const DownloadStartPayloadSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  thumbnail: Schema.optional(Schema.String),
  duration: Schema.optional(Schema.Number),
  totalBytes: Schema.optional(Schema.Number),
  source: Schema.optional(Schema.String),
  isPlaylist: Schema.optional(Schema.Boolean),
  playlistIndex: Schema.optional(Schema.Number),
  playlistCount: Schema.optional(Schema.Number),
});
export type DownloadStartPayload = typeof DownloadStartPayloadSchema.Type;

export const DownloadProgressPayloadSchema = Schema.Struct({
  id: Schema.String,
  downloadedBytes: Schema.Number,
  totalBytesEstimate: Schema.optional(Schema.Number),
  speed: Schema.optional(Schema.Number),
  eta: Schema.optional(Schema.Number),
  playlistIndex: Schema.optional(Schema.Number),
  playlistCount: Schema.optional(Schema.Number),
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
  playlistCount: Schema.optional(Schema.Number),
});
export type DownloadCompletePayload = typeof DownloadCompletePayloadSchema.Type;

export const DownloadExistsPayloadSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  filePath: Schema.String,
  url: Schema.String,
  playlistItem: Schema.optional(Schema.Number),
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

export type UpdateStatusKind =
  "checking" | "update-available" | "downloading" | "download-complete" | "up-to-date" | "error";

export interface UpdateStatusPayload {
  readonly status: UpdateStatusKind;
  readonly version?: string;
  readonly percent?: number;
  readonly error?: string;
}

export type UpdateStatus = UpdateStatusKind | UpdateStatusPayload;

export interface AppRequests {
  applyUpdate: {
    params: void;
    response: void;
  };
  checkAppUpdate: {
    params: void;
    response: void;
  };
  getUpdateStatus: {
    params: void;
    response: UpdateStatusPayload | null;
  };

  startDownload: {
    params: StartDownloadParams;
    response: string;
  };
  probeUrl: {
    params: ProbeUrlParams;
    response: MediaProbeResult;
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
  openFile: {
    params: ShowItemInFolderParams;
    response: void;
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
  setPreferences: {
    params: ReadonlyArray<PreferenceUpdate>;
    response: void;
  };
  clearPreferences: {
    params: void;
    response: void;
  };
  resetDownloadArchive: {
    params: void;
    response: void;
  };
  previewCommand: {
    params: PreviewCommandParams;
    response: string;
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
  updateStatus: UpdateStatusPayload;

  binarySetupProgress: BinarySetupProgressPayload;
  binaryUpdateState: BinaryUpdateState;
  encodersChanged: void;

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

// Compile-time exhaustiveness checks linking channels.ts to AppRequests/AppEvents.
type _AssertRequestsExact =
  Exclude<RequestName, keyof AppRequests> extends never
    ? Exclude<keyof AppRequests, RequestName> extends never
      ? true
      : never
    : never;
type _AssertEventsExact =
  Exclude<EventName, keyof AppEvents> extends never
    ? Exclude<keyof AppEvents, EventName> extends never
      ? true
      : never
    : never;
const _requestsExact: _AssertRequestsExact = true;
const _eventsExact: _AssertEventsExact = true;
void _requestsExact;
void _eventsExact;

export { EVENT_NAMES, eventChannel, REQUEST_NAMES, requestChannel } from "./channels";
export type { EventName, RequestName } from "./channels";

export type AppRequestClient = {
  readonly [K in keyof AppRequests]: AppRequests[K]["params"] extends void
    ? () => Promise<AppRequests[K]["response"]>
    : undefined extends AppRequests[K]["params"]
      ? (params?: AppRequests[K]["params"]) => Promise<AppRequests[K]["response"]>
      : (params: AppRequests[K]["params"]) => Promise<AppRequests[K]["response"]>;
};

export interface DesktopApi {
  readonly request: AppRequestClient;
  readonly on: <K extends keyof AppEvents>(
    event: K,
    listener: (payload: AppEvents[K]) => void,
  ) => () => void;
}
