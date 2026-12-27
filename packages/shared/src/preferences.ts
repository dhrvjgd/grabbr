import { Schema, SchemaAST } from "effect";

import {
  DEFAULT_VAAPI_CONFIG,
  DEFAULT_VIDEOTOOLBOX_CONFIG,
  FFmpegACodecEnum,
  FFmpegEncoderEnum,
  FFmpegEncoderSchema,
  FFmpegPresetAMFEnum,
  FFmpegPresetCPUEnum,
  FFmpegPresetNVENCEnum,
  FFmpegPresetQSVEnum,
  FFmpegTargetEnum,
  FFmpegVCodecAMFEnum,
  FFmpegVCodecCPUEnum,
  FFmpegVCodecNVIDIAEnum,
  FFmpegVCodecQSVEnum,
} from "./ffmpeg";
import type { DeepKeyOf, DeepValue } from "./utils";
import {
  AudioFormatEnum,
  AudioPreferencesSchema,
  AudioQualityEnum,
  BasePreferencesSchema,
  DEFAULT_FORMAT_SORT_ORDER,
  JsRuntimesEnum,
  VideoCodecEnum,
  VideoMergeOutputFormatEnum,
  VideoPreferencesSchema,
} from "./ytdlp";

export const MediaTypeEnum = {
  AUDIO: "audio",
  VIDEO: "video",
} as const;
export type MediaTypeEnum = (typeof MediaTypeEnum)[keyof typeof MediaTypeEnum];

export const DownloadModeEnum = {
  ASK: "ask",
  SELECT: "select",
} as const;
export type DownloadModeEnum = (typeof DownloadModeEnum)[keyof typeof DownloadModeEnum];

export const MediaTypeSchema = Schema.Literals([MediaTypeEnum.AUDIO, MediaTypeEnum.VIDEO]);
export const DownloadModeSchema = Schema.Literals([DownloadModeEnum.ASK, DownloadModeEnum.SELECT]);

export const PreferencesSchema = Schema.Struct({
  type: MediaTypeSchema,
  downloadMode: DownloadModeSchema,
  downloadHistoryLimit: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  supportedEncoders: Schema.Array(FFmpegEncoderSchema),
  encoderDetectionError: Schema.optional(Schema.String),
  appVersion: Schema.String,
  base: BasePreferencesSchema,
  audio: AudioPreferencesSchema,
  video: VideoPreferencesSchema,
});

export type Preferences = typeof PreferencesSchema.Type;

export type PreferenceMap = {
  [K in DeepKeyOf<Preferences>]: DeepValue<Preferences, K>;
};

export type PreferenceKey = keyof PreferenceMap;
export type PreferenceUpdate = {
  readonly key: PreferenceKey;
  readonly value: PreferenceMap[PreferenceKey];
};

export const DEFAULT_MAX_CONCURRENT_DOWNLOADS = 3;

export const DefaultPreferences: Preferences = Schema.decodeSync(PreferencesSchema)({
  type: MediaTypeEnum.AUDIO,
  downloadMode: DownloadModeEnum.ASK,
  downloadHistoryLimit: 100,
  supportedEncoders: [FFmpegEncoderEnum.CPU],
  appVersion: "x.x.x",
  base: {
    general: { jsRuntimes: JsRuntimesEnum.NODE },
    filesystem: {
      noOverwrites: true,
      noPart: false,
      playlistFolder: true,
      restrictFilenames: true,
      output: "",
      cookies: "",
    },
    videoSelection: { noPlaylist: true },
  },
  audio: {
    custom: {
      postProcessing: {
        audioFormat: AudioFormatEnum.MP3,
        audioQuality: AudioQualityEnum.ZERO,
        embedThumbnail: true,
        embedMetadata: true,
        embedChapters: true,
        postOverwrites: true,
      },
    },
  },
  video: {
    custom: {
      videoFormat: {
        format: "bv+ba/best",
        mergeOutputFormat: VideoMergeOutputFormatEnum.MP4,
        formatSort: {
          enabled: false,
          vcodec: VideoCodecEnum.H264,
          acodec: null,
          fps: null,
          hdr: null,
          preferSmallest: false,
          order: [...DEFAULT_FORMAT_SORT_ORDER],
        },
      },
      postProcessing: {
        embedThumbnail: true,
        embedMetadata: true,
        embedChapters: true,
        embedSubs: true,
        postOverwrites: true,
        postProcessorArgs: {
          enabled: false,
          keepHdr: true,
          target: FFmpegTargetEnum.MERGER_FFMPEG,
          audioCodec: FFmpegACodecEnum.AAC,
          encoder: FFmpegEncoderEnum.CPU,
          cpu: {
            preset: FFmpegPresetCPUEnum.MEDIUM,
            videoCodec: FFmpegVCodecCPUEnum.LIBX264,
            crf: 20,
          },
          nvenc: {
            preset: FFmpegPresetNVENCEnum.P5,
            videoCodec: FFmpegVCodecNVIDIAEnum.H264_NVENC,
            cq: 20,
          },
          amf: {
            preset: FFmpegPresetAMFEnum.quality,
            videoCodec: FFmpegVCodecAMFEnum.H264_AMF,
            qp: 20,
          },
          qsv: {
            preset: FFmpegPresetQSVEnum.medium,
            videoCodec: FFmpegVCodecQSVEnum.H264_QSV,
            globalQuality: 20,
          },
          videotoolbox: { ...DEFAULT_VIDEOTOOLBOX_CONFIG },
          vaapi: { ...DEFAULT_VAAPI_CONFIG },
        },
      },
    },
  },
});

const FORBIDDEN_PATH_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const READ_ONLY_PREFERENCE_ROOTS = new Set([
  "appVersion",
  "supportedEncoders",
  "encoderDetectionError",
]);

const hasForbiddenSegment = (segments: ReadonlyArray<string>): boolean =>
  segments.some((segment) => FORBIDDEN_PATH_SEGMENTS.has(segment));

export const isReadOnlyPreferencePath = (key: string): boolean => {
  const root = key.split(".")[0];
  return root !== undefined && READ_ONLY_PREFERENCE_ROOTS.has(root);
};

export const getByPath = (obj: unknown, path: string): unknown => {
  const segments = path.split(".");
  if (hasForbiddenSegment(segments)) return undefined;
  return segments.reduce<unknown>((acc, segment) => {
    if (acc !== null && typeof acc === "object" && Object.hasOwn(acc, segment)) {
      return (acc as Record<string, unknown>)[segment];
    }
    return undefined;
  }, obj);
};

// Deep-clone plain JSON-shaped data by traversal. Unlike structuredClone,
// this also works on Proxy-wrapped objects (e.g. Svelte $state), which
// structuredClone rejects with a DataCloneError.
const clonePlain = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => clonePlain(item));
  }
  if (value !== null && typeof value === "object") {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype === Object.prototype || prototype === null) {
      const out: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(value)) {
        out[key] = clonePlain(entry);
      }
      return out;
    }
    return value;
  }
  return value;
};

const writePath = (obj: Record<string, unknown>, path: string, value: unknown): void => {
  const segments = path.split(".");
  if (segments.some((s) => s.length === 0) || hasForbiddenSegment(segments)) {
    throw new Error(`Invalid preference path: ${path}`);
  }

  let current = obj;

  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i]!;
    const next = Object.hasOwn(current, key) ? current[key] : undefined;
    if (next === null || typeof next !== "object" || Array.isArray(next)) {
      current[key] = {};
    }
    current = current[key] as Record<string, unknown>;
  }

  const leaf = segments[segments.length - 1];
  if (leaf !== undefined) {
    if (value === undefined) {
      delete current[leaf];
    } else {
      current[leaf] = clonePlain(value);
    }
  }
};

// Build a single independent snapshot, applying parent and child writes in order.
export const withByPaths = <T extends Record<string, unknown>>(
  obj: T,
  updates: ReadonlyArray<{ readonly key: string; readonly value: unknown }>,
): T => {
  const clone = clonePlain(obj) as T;
  for (const { key, value } of updates) writePath(clone, key, value);
  return clone;
};

export const withByPath = <T extends Record<string, unknown>>(
  obj: T,
  path: string,
  value: unknown,
): T => withByPaths(obj, [{ key: path, value }]);

export const decodePreferences = Schema.decodeUnknownEffect(PreferencesSchema);

const hasAstPath = (ast: SchemaAST.AST, segments: ReadonlyArray<string>): boolean => {
  if (segments.length === 0) return true;

  if (SchemaAST.isUnion(ast)) {
    return ast.types.some(
      (member) =>
        !SchemaAST.isUndefined(member) && !SchemaAST.isNull(member) && hasAstPath(member, segments),
    );
  }

  if (SchemaAST.isObjects(ast)) {
    const [head, ...tail] = segments;
    if (head === undefined) return false;
    const prop = ast.propertySignatures.find((ps) => ps.name === head);
    if (prop) {
      return hasAstPath(prop.type, tail);
    }
    if (ast.indexSignatures.length > 0 && tail.length === 0) {
      return true;
    }
    return false;
  }

  return false;
};

export const isPreferencePath = (key: string): key is PreferenceKey => {
  const segments = key.split(".");
  return (
    segments.every((s) => s.length > 0) &&
    !hasForbiddenSegment(segments) &&
    hasAstPath(PreferencesSchema.ast, segments)
  );
};
