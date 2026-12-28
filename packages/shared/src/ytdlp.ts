import { Schema } from "effect";

import { FFmpegAPISchema } from "./ffmpeg";

export const JsRuntimesEnum = {
  NODE: "node",
  BUN: "bun",
  DENO: "deno",
  QUICKJS: "quickjs",
} as const;
export type JsRuntimesEnum = (typeof JsRuntimesEnum)[keyof typeof JsRuntimesEnum];

export const AudioFormatEnum = {
  BEST: "best",
  AAC: "aac",
  ALAC: "alac",
  FLAC: "flac",
  M4A: "m4a",
  MP3: "mp3",
  OPUS: "opus",
  VORBIS: "vorbis",
  WAV: "wav",
} as const;
export type AudioFormatEnum = (typeof AudioFormatEnum)[keyof typeof AudioFormatEnum];

export const AudioQualityEnum = {
  BEST: "best",
  ZERO: "0",
  ONE: "1",
  TWO: "2",
  THREE: "3",
  FOUR: "4",
  FIVE: "5",
  SIX: "6",
  SEVEN: "7",
  EIGHT: "8",
  NINE: "9",
  TEN: "10",
  "320K": "320K",
  "256K": "256K",
  "224K": "224K",
  "192K": "192K",
  "160K": "160K",
  "128K": "128K",
  "96K": "96K",
  "64K": "64K",
} as const;
export type AudioQualityEnum = (typeof AudioQualityEnum)[keyof typeof AudioQualityEnum];

export const VideoMergeOutputFormatEnum = {
  MKV: "mkv",
  MOV: "mov",
  MP4: "mp4",
  WEBM: "webm",
  AVI: "avi",
  FLV: "flv",
} as const;
export type VideoMergeOutputFormatEnum =
  (typeof VideoMergeOutputFormatEnum)[keyof typeof VideoMergeOutputFormatEnum];

// yt-dlp YouTube extractor `player_client` values (client spoofing).
// "default" means yt-dlp picks its own clients (tv_samsung/visionos).
export const PlayerClientEnum = {
  DEFAULT: "default",
  TV: "tv",
  TV_SIMPLY: "tv_simply",
  ANDROID: "android",
  ANDROID_VR: "android_vr",
  IOS: "ios",
  VISIONOS: "visionos",
  WEB: "web",
  MWEB: "mweb",
} as const;
export type PlayerClientEnum = (typeof PlayerClientEnum)[keyof typeof PlayerClientEnum];

export const PlayerClientSchema = Schema.Literals([
  PlayerClientEnum.DEFAULT,
  PlayerClientEnum.TV,
  PlayerClientEnum.TV_SIMPLY,
  PlayerClientEnum.ANDROID,
  PlayerClientEnum.ANDROID_VR,
  PlayerClientEnum.IOS,
  PlayerClientEnum.VISIONOS,
  PlayerClientEnum.WEB,
  PlayerClientEnum.MWEB,
]);

export const YtdlpUpdateChannelEnum = {
  STABLE: "stable",
  NIGHTLY: "nightly",
} as const;
export type YtdlpUpdateChannel =
  (typeof YtdlpUpdateChannelEnum)[keyof typeof YtdlpUpdateChannelEnum];

export const YtdlpUpdateChannelSchema = Schema.Literals([
  YtdlpUpdateChannelEnum.STABLE,
  YtdlpUpdateChannelEnum.NIGHTLY,
]);

export const COOKIE_BROWSERS = [
  { value: "", label: "None" },
  { value: "brave", label: "Brave" },
  { value: "chrome", label: "Chrome" },
  { value: "chromium", label: "Chromium" },
  { value: "edge", label: "Edge" },
  { value: "firefox", label: "Firefox" },
  { value: "opera", label: "Opera" },
  { value: "safari", label: "Safari" },
  { value: "vivaldi", label: "Vivaldi" },
  { value: "whale", label: "Whale" },
] as const;

export const FilenameTokenEnum = {
  PLAYLIST_INDEX: "playlist_index",
  TITLE: "title",
  UPLOADER: "uploader",
  UPLOAD_DATE: "upload_date",
  QUALITY: "height",
  ID: "id",
} as const;
export type FilenameTokenId = (typeof FilenameTokenEnum)[keyof typeof FilenameTokenEnum];

export const FilenameTokenSchema = Schema.Literals([
  FilenameTokenEnum.PLAYLIST_INDEX,
  FilenameTokenEnum.TITLE,
  FilenameTokenEnum.UPLOADER,
  FilenameTokenEnum.UPLOAD_DATE,
  FilenameTokenEnum.QUALITY,
  FilenameTokenEnum.ID,
]);

export const FILENAME_TOKEN_META: ReadonlyArray<{
  readonly id: FilenameTokenId;
  readonly label: string;
  readonly template: string;
  readonly sample: string;
  readonly playlistSample: string;
  readonly optional?: boolean;
}> = [
  {
    id: FilenameTokenEnum.PLAYLIST_INDEX,
    label: "Playlist #",
    template: "%(playlist_index)s",
    sample: "",
    playlistSample: "01",
    optional: true,
  },
  {
    id: FilenameTokenEnum.TITLE,
    label: "Title",
    template: "%(title)s",
    sample: "My Video",
    playlistSample: "My Video",
  },
  {
    id: FilenameTokenEnum.UPLOADER,
    label: "Channel",
    template: "%(uploader,channel)s",
    sample: "Acme Studio",
    playlistSample: "Acme Studio",
  },
  {
    id: FilenameTokenEnum.UPLOAD_DATE,
    label: "Upload Date",
    template: "%(upload_date>%Y-%m-%d)s",
    sample: "2026-05-12",
    playlistSample: "2026-05-12",
  },
  {
    id: FilenameTokenEnum.QUALITY,
    label: "Quality",
    template: "%(height&{}p|)s",
    sample: "1080p",
    playlistSample: "1080p",
    optional: true,
  },
  {
    id: FilenameTokenEnum.ID,
    label: "Video ID",
    template: "%(id)s",
    sample: "dQw4w9WgXcQ",
    playlistSample: "dQw4w9WgXcQ",
  },
];

export const FILENAME_SEPARATORS = [
  { value: " - ", label: "Dash ( - )" },
  { value: "_", label: "Underscore (_)" },
  { value: " ", label: "Space" },
  { value: ".", label: "Dot (.)" },
] as const;

export const FilenameSeparatorSchema = Schema.Literals([" - ", "_", " ", "."]);
export type FilenameSeparator = typeof FilenameSeparatorSchema.Type;

export const DEFAULT_FILENAME_TOKENS: readonly FilenameTokenId[] = [
  FilenameTokenEnum.PLAYLIST_INDEX,
  FilenameTokenEnum.TITLE,
];
export const DEFAULT_FILENAME_SEPARATOR: FilenameSeparator = " - ";

const TOKEN_BY_ID = new Map<FilenameTokenId, (typeof FILENAME_TOKEN_META)[number]>(
  FILENAME_TOKEN_META.map((item) => [item.id, item]),
);

// yt-dlp removes leading/trailing whitespace in restricted replacement fields,
// including the spaces around a dash. Pick a literal separator it will preserve.
const filenameSeparator = (separator: FilenameSeparator, restricted: boolean) =>
  restricted ? separator.trim() || "_" : separator;

// A filename made only of optional fields would become ".mp3" on a single
// audio download. Use the same fallback for the preview and the actual file.
const filenameParts = (tokens: readonly FilenameTokenId[]) => {
  const parts = tokens.flatMap((id) => TOKEN_BY_ID.get(id) ?? []);
  if (parts.every((part) => part.optional)) parts.push(TOKEN_BY_ID.get(FilenameTokenEnum.TITLE)!);
  return parts;
};

export const compileFilenamePattern = (
  tokens: readonly FilenameTokenId[],
  separator: FilenameSeparator = DEFAULT_FILENAME_SEPARATOR,
  clipLabel?: string,
  restricted = false,
): string => {
  const list = filenameParts(tokens);
  const safeSep = filenameSeparator(separator, restricted);
  const anchor = list.findIndex((part) => !part.optional);
  // Attach the separator to the optional part, so it vanishes with that part.
  const parts = list.map(({ id, template, optional }, idx) => {
    const prefix = idx > anchor ? safeSep : "";
    if (!optional) return prefix + template;
    const suffix = idx < anchor ? safeSep : "";
    const unit = id === FilenameTokenEnum.QUALITY ? "p" : "";
    return `%(${id}&${prefix}{}${unit}${suffix}|)s`;
  });

  const stem = parts.join("");
  return clipLabel ? `${stem} [${clipLabel}].%(ext)s` : `${stem}.%(ext)s`;
};

export const previewFilename = (
  tokens: readonly FilenameTokenId[],
  separator: FilenameSeparator = DEFAULT_FILENAME_SEPARATOR,
  options?: {
    readonly isPlaylist?: boolean;
    readonly ext?: string;
    readonly clipLabel?: string;
    readonly restricted?: boolean;
  },
): string => {
  const list = filenameParts(tokens);
  const isPlaylist = options?.isPlaylist ?? false;
  const format = options?.ext ?? "mp4";
  const ext = format === "alac" ? "m4a" : format === "vorbis" ? "ogg" : format;
  const parts: string[] = [];
  for (const meta of list) {
    if (meta.id === FilenameTokenEnum.QUALITY && !["mp4", "mkv", "webm"].includes(ext)) continue;
    const value = isPlaylist ? meta.playlistSample : meta.sample;
    if (value) parts.push(value);
  }
  const restricted = options?.restricted ?? false;
  const stem = parts
    .map((value) => (restricted ? value.replaceAll(" ", "_") : value))
    .join(filenameSeparator(separator, restricted));
  const clip = options?.clipLabel ? ` [${options.clipLabel}]` : "";
  return `${stem}${clip}.${ext}`;
};

// yt-dlp uses one-based indices, negative offsets and inclusive start:end:step slices.
export const normalizePlaylistItems = (raw: string): string =>
  raw.trim().replace(/\s*([,:-])\s*/g, "$1");

export const isValidPlaylistItemsRange = (raw: string): boolean => {
  if (!raw.trim()) return true;
  return normalizePlaylistItems(raw)
    .split(",")
    .every((item) => {
      if (!item || item === "-") return false;
      const match = /^([+-]?\d+)?(?:([:-])([+-]?\d+)?(?::([+-]?\d+))?)?$/.exec(item);
      if (!match) return false;
      return [match[1], match[3], match[4]].every(
        (part) => part === undefined || (Number.isSafeInteger(Number(part)) && Number(part) !== 0),
      );
    });
};

export const VideoCodecEnum = {
  AV01: "av01",
  VP9_2: "vp9.2",
  VP9: "vp9",
  H265: "h265",
  H264: "h264",
  VP8: "vp8",
  H263: "h263",
  THEORA: "theora",
} as const;
export type VideoCodecEnum = (typeof VideoCodecEnum)[keyof typeof VideoCodecEnum];

export const FormatSortAudioCodecEnum = {
  FLAC: "flac",
  ALAC: "alac",
  WAV: "wav",
  AIFF: "aiff",
  OPUS: "opus",
  VORBIS: "vorbis",
  AAC: "aac",
  MP4A: "mp4a",
  MP3: "mp3",
  AC4: "ac4",
  EAC3: "eac3",
  AC3: "ac3",
  DTS: "dts",
} as const;
export type FormatSortAudioCodecEnum =
  (typeof FormatSortAudioCodecEnum)[keyof typeof FormatSortAudioCodecEnum];

export const FormatSortHdrEnum = {
  DV: "DV",
  HDR12: "HDR12",
  HDR10_PLUS: "HDR10+",
  HDR10: "HDR10",
  HLG: "HLG",
  SDR: "SDR",
} as const;
export type FormatSortHdrEnum = (typeof FormatSortHdrEnum)[keyof typeof FormatSortHdrEnum];

export const FormatSortFieldEnum = {
  VCODEC: "vcodec",
  ACODEC: "acodec",
  FPS: "fps",
  HDR: "hdr",
  RES: "res",
  SIZE: "size",
} as const;
export type FormatSortFieldEnum = (typeof FormatSortFieldEnum)[keyof typeof FormatSortFieldEnum];

export const FormatSortFieldSchema = Schema.Literals([
  FormatSortFieldEnum.VCODEC,
  FormatSortFieldEnum.ACODEC,
  FormatSortFieldEnum.FPS,
  FormatSortFieldEnum.HDR,
  FormatSortFieldEnum.RES,
  FormatSortFieldEnum.SIZE,
]);

export const DEFAULT_FORMAT_SORT_ORDER: readonly FormatSortFieldEnum[] = [
  FormatSortFieldEnum.VCODEC,
  FormatSortFieldEnum.ACODEC,
  FormatSortFieldEnum.FPS,
  FormatSortFieldEnum.HDR,
  FormatSortFieldEnum.RES,
  FormatSortFieldEnum.SIZE,
];

/**
 * Returns a complete, deduplicated priority order containing every supported
 * `FormatSortFieldEnum`, preserving `order` relative positions first.
 */
export const normalizeFormatSortOrder = (
  order?: readonly FormatSortFieldEnum[],
): FormatSortFieldEnum[] => {
  const result: FormatSortFieldEnum[] = [];
  const seen = new Set<FormatSortFieldEnum>();
  for (const field of order ?? []) {
    if (!seen.has(field)) {
      seen.add(field);
      result.push(field);
    }
  }
  for (const field of DEFAULT_FORMAT_SORT_ORDER) {
    if (!seen.has(field)) {
      seen.add(field);
      result.push(field);
    }
  }
  return result;
};

export const QLTY_CHNG_AUDIO_FMTS: readonly AudioFormatEnum[] = [
  AudioFormatEnum.OPUS,
  AudioFormatEnum.M4A,
  AudioFormatEnum.MP3,
  AudioFormatEnum.VORBIS,
];

export const THUMB_EMBED_AUDIO_FMTS: readonly AudioFormatEnum[] = [
  AudioFormatEnum.FLAC,
  AudioFormatEnum.OPUS,
  AudioFormatEnum.M4A,
  AudioFormatEnum.MP3,
];

export const THUMB_EMBED_VIDEO_FMTS: readonly VideoMergeOutputFormatEnum[] = [
  VideoMergeOutputFormatEnum.MP4,
  VideoMergeOutputFormatEnum.MKV,
  VideoMergeOutputFormatEnum.MOV,
];

export const SUB_EMBED_VIDEO_FMTS: readonly VideoMergeOutputFormatEnum[] = [
  VideoMergeOutputFormatEnum.MP4,
  VideoMergeOutputFormatEnum.MKV,
  VideoMergeOutputFormatEnum.WEBM,
];

const LEGACY_HEIGHT_FORMAT_RE = /^bv\[height<=(\d+)\]\+ba\/best$/;

const CREDENTIAL_LONG_FLAGS = [
  "--username",
  "--password",
  "--twofactor",
  "--video-password",
  "--netrc-cmd",
  "--cookies",
  "--cookies-from-browser",
  "--add-headers",
  "--downloader-args",
  "--ap-username",
  "--ap-password",
] as const;

export const SPONSORBLOCK_CATEGORIES = [
  {
    id: "sponsor",
    label: "Sponsor",
    description: "Paid promotion, referrals, and direct ads",
    markOnly: false,
  },
  {
    id: "selfpromo",
    label: "Self-promo",
    description: "Unpaid merch, Patreon, or channel plugs",
    markOnly: false,
  },
  {
    id: "interaction",
    label: "Interaction",
    description: "Reminders to like, subscribe, or comment",
    markOnly: false,
  },
  {
    id: "intro",
    label: "Intro",
    description: "Opening animations and filler intros",
    markOnly: false,
  },
  {
    id: "outro",
    label: "Outro",
    description: "End cards and credits",
    markOnly: false,
  },
  {
    id: "filler",
    label: "Filler",
    description: "Tangential jokes or off-topic segments",
    markOnly: false,
  },
  {
    id: "hook",
    label: "Hook",
    description: "Teaser clips before the main content",
    markOnly: false,
  },
  {
    id: "preview",
    label: "Preview",
    description: "Recaps or hooks previewing the video",
    markOnly: false,
  },
  {
    id: "music_offtopic",
    label: "Non-music",
    description: "Talking or skits inside music videos",
    markOnly: false,
  },
  {
    id: "poi_highlight",
    label: "Highlight",
    description: "Best moment timestamp (mark only)",
    markOnly: true,
  },
  {
    id: "chapter",
    label: "Chapter",
    description: "SponsorBlock chapter markers (mark only)",
    markOnly: true,
  },
] as const;

export type SponsorBlockSelectableCategory = (typeof SPONSORBLOCK_CATEGORIES)[number]["id"];

export const DEFAULT_SPONSORBLOCK_CATEGORIES: readonly SponsorBlockSelectableCategory[] = [
  "sponsor",
  "selfpromo",
  "interaction",
];

export const COMMON_LANGUAGE_OPTIONS = [
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "hi", label: "Hindi" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "pt", label: "Portuguese" },
  { code: "zh", label: "Chinese" },
  { code: "ru", label: "Russian" },
  { code: "ar", label: "Arabic" },
  { code: "it", label: "Italian" },
] as const;

export const COMMON_SUBTITLE_LANG_PRESETS = [
  { value: "", label: "Default (en)" },
  { value: "en", label: "en" },
  { value: "en.*,en", label: "en.*" },
  { value: "es", label: "es" },
  { value: "hi", label: "hi" },
  { value: "ja", label: "ja" },
  { value: "all", label: "All" },
] as const;

const AUDIO_LANGUAGE_CODE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const SUBTITLE_LANG_TOKEN_RE = /^[a-zA-Z0-9._*-]+$/;
const CLIP_TIMESTAMP_RE =
  /^(?:(\d{1,3}):([0-5]\d):([0-5]\d)|(\d{1,3}):([0-5]\d)|(\d+))(\.\d{1,3})?$/;
const VIDEO_HEIGHT_SELECTOR_RE = /^bv\[height<=(\d+)\]\+ba\/b\[height<=\1\]\/best$/;

/**
 * Validates a BCP-47-like audio language tag (preserving case for yt-dlp
 * exact matching such as `en-US`, `pt-BR`, `zh-Hans`).
 */
export const normalizeAudioLanguage = (raw?: string | null): string | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !AUDIO_LANGUAGE_CODE_RE.test(trimmed)) return undefined;
  return trimmed;
};

// Construct video, audio and fallback selectors together. Parsing an already
// expanded language selector would lose its resolution cap and muxed fallbacks.
export const applyMultistreamsToFormat = (
  format: string,
  options?: {
    readonly audioMultistreams?: boolean;
    readonly videoMultistreams?: boolean;
    readonly audioLang?: string | null;
  },
): string => {
  const { audioMultistreams, videoMultistreams, audioLang } = options ?? {};
  const normalized = normalizeVideoFormatSelector(format);
  const lang = audioMultistreams ? undefined : normalizeAudioLanguage(audioLang);
  const heightMatch = VIDEO_HEIGHT_SELECTOR_RE.exec(normalized);
  if (!heightMatch && !lang && !audioMultistreams && !videoMultistreams) return normalized;

  const filters = lang ? [`[language=${lang}]`] : [];
  if (lang && !lang.includes("-")) filters.push(`[language^=${lang}-]`);
  const audioChoices = audioMultistreams
    ? ["mergeall[vcodec=none]"]
    : filters.map((filter) => "ba" + filter);
  if (normalized === "bestaudio/best") return [...audioChoices, normalized].join("/");

  if (!heightMatch && normalized !== "bv+ba/best") return normalized;
  const height = heightMatch ? `[height<=${heightMatch[1]!}]` : "";
  const video = videoMultistreams
    ? `(mergeall[acodec=none]${height}/bv${height})`
    : audioMultistreams
      ? `(bv${height})`
      : `bv${height}`;
  const audio = audioChoices.length ? `(${[...audioChoices, "ba"].join("/")})` : "ba";
  const fallbacks = filters.map((filter) => `b${height}${filter}`);
  if (height) fallbacks.push(`b${height}`);
  fallbacks.push("best");
  // "best" needs a combined stream. When even the smallest split video
  // exceeds the preset, keep audio and use the lowest available video.
  if (height) fallbacks.push(`wv+${audio}`);
  return [`${video}+${audio}`, ...fallbacks].join("/");
};

export const applyAudioLanguageToFormat = (format: string, audioLang?: string | null): string =>
  applyMultistreamsToFormat(format, { audioLang });

/**
 * Normalizes a comma-separated `--sub-langs` string, stripping empty entries
 * and rejecting tokens that contain unsafe characters.
 */
export const normalizeSubtitleLangs = (raw?: string | null): string | undefined => {
  if (!raw) return undefined;
  const tokens = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && SUBTITLE_LANG_TOKEN_RE.test(part));
  if (tokens.length === 0) return undefined;
  return [...new Set(tokens)].join(",");
};

/**
 * Parses `SS`, `MM:SS`, or `HH:MM:SS` (with optional `.ms`) into seconds.
 */
export const parseTimestampToSeconds = (raw: string): number | undefined => {
  const trimmed = raw.trim();
  const match = CLIP_TIMESTAMP_RE.exec(trimmed);
  if (!match) return undefined;
  const frac = match[7] ? Number(match[7]) : 0;
  if (match[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + frac;
  }
  if (match[4] !== undefined && match[5] !== undefined) {
    return Number(match[4]) * 60 + Number(match[5]) + frac;
  }
  if (match[6] !== undefined) {
    return Number(match[6]) + frac;
  }
  return undefined;
};

const pad2 = (n: number): string => String(n).padStart(2, "0");

export const normalizeClipTimestamp = (raw?: string | null): string | undefined => {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const seconds = parseTimestampToSeconds(trimmed);
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return undefined;
  const whole = Math.floor(seconds);
  const frac = Math.round((seconds - whole) * 1000);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const base = hrs > 0 ? `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}` : `${pad2(mins)}:${pad2(secs)}`;
  if (frac <= 0) return base;
  return `${base}.${String(frac).padStart(3, "0").replace(/0+$/, "")}`;
};

export interface DownloadSectionResult {
  readonly section?: string;
  readonly label?: string;
  readonly startSeconds?: number;
  readonly endSeconds?: number;
  readonly error?: string;
}

/**
 * Validates optional clip start/end strings and builds a yt-dlp
 * `--download-sections` value (`*start-end`) plus a filesystem-safe label.
 */
export const buildDownloadSectionArg = (
  rawStart?: string | null,
  rawEnd?: string | null,
): DownloadSectionResult => {
  const startText = rawStart?.trim() ?? "";
  const endText = rawEnd?.trim() ?? "";
  if (!startText && !endText) return {};

  const startSeconds = startText ? parseTimestampToSeconds(startText) : undefined;
  if (startText && startSeconds === undefined) {
    return { error: "Start time must be SS, MM:SS, or HH:MM:SS." };
  }
  const endSeconds = endText ? parseTimestampToSeconds(endText) : undefined;
  if (endText && endSeconds === undefined) {
    return { error: "End time must be SS, MM:SS, or HH:MM:SS." };
  }
  if (startSeconds !== undefined && endSeconds !== undefined && endSeconds <= startSeconds) {
    return { error: "End time must be after start time." };
  }
  if (startSeconds === undefined && endSeconds !== undefined && endSeconds <= 0) {
    return { error: "End time must be greater than 0." };
  }

  const startNorm = startText ? normalizeClipTimestamp(startText)! : "00:00";
  const endNorm = endText ? normalizeClipTimestamp(endText)! : "inf";
  const safePart = (value: string) => value.replaceAll(":", "-");
  const label = `${safePart(startNorm)} to ${endNorm === "inf" ? "end" : safePart(endNorm)}`;
  return {
    section: `*${startNorm}-${endNorm}`,
    label,
    startSeconds,
    endSeconds,
  };
};

let languageNames: Intl.DisplayNames | undefined;

export const formatLanguageLabel = (code: string): string => {
  const trimmed = code.trim();
  if (!trimmed) return "";
  try {
    const cleanCode = trimmed.replace(/-orig$/i, "");
    languageNames ??= new Intl.DisplayNames(["en"], { type: "language" });
    const name = languageNames.of(cleanCode);
    if (name && name.toLowerCase() !== cleanCode.toLowerCase()) {
      return /-orig$/i.test(trimmed) ? `${name} (original)` : name;
    }
  } catch {
    // Fallback to raw code when Intl doesn't recognize the tag.
  }
  return trimmed;
};

export const sanitizeCliArgsForDisplay = (tokens: readonly string[]): string[] => {
  const out: string[] = [];
  let afterDoubleDash = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token === "--") {
      afterDoubleDash = true;
      out.push(token);
      continue;
    }
    if (afterDoubleDash) {
      out.push(token);
      continue;
    }
    const eqIndex = token.indexOf("=");
    const flag = eqIndex > 0 ? token.slice(0, eqIndex) : token;
    if (CREDENTIAL_LONG_FLAGS.includes(flag as (typeof CREDENTIAL_LONG_FLAGS)[number])) {
      if (eqIndex > 0) {
        out.push(`${flag}=[redacted]`);
      } else {
        out.push(flag);
        if (i + 1 < tokens.length) {
          out.push("[redacted]");
          i++;
        }
      }
      continue;
    }
    if (flag === "--proxy" || flag === "--geo-verification-proxy") {
      if (eqIndex > 0) {
        const val = token.slice(eqIndex + 1).replace(/(:\/\/)[^/@]+:[^/@]*@/, "$1[redacted]@");
        out.push(`${flag}=${val}`);
      } else {
        out.push(token);
        if (i + 1 < tokens.length) {
          out.push(tokens[i + 1]!.replace(/(:\/\/)[^/@]+:[^/@]*@/, "$1[redacted]@"));
          i++;
        }
      }
      continue;
    }
    out.push(token);
  }
  return out;
};

/**
 * Upgrades legacy `bv[height<=H]+ba/best` format selectors so single-stream
 * fallbacks (`b[height<=H]`) also honor the configured height ceiling.
 */
export const normalizeVideoFormatSelector = (format: string): string => {
  const match = LEGACY_HEIGHT_FORMAT_RE.exec(format);
  if (!match) return format;
  const height = match[1]!;
  return `bv[height<=${height}]+ba/b[height<=${height}]/best`;
};

export const JsRuntimeSchema = Schema.Literals([
  JsRuntimesEnum.NODE,
  JsRuntimesEnum.BUN,
  JsRuntimesEnum.DENO,
  JsRuntimesEnum.QUICKJS,
]);

export const AudioFormatSchema = Schema.Literals([
  AudioFormatEnum.BEST,
  AudioFormatEnum.AAC,
  AudioFormatEnum.ALAC,
  AudioFormatEnum.FLAC,
  AudioFormatEnum.M4A,
  AudioFormatEnum.MP3,
  AudioFormatEnum.OPUS,
  AudioFormatEnum.VORBIS,
  AudioFormatEnum.WAV,
]);

export const AudioQualitySchema = Schema.Literals([
  AudioQualityEnum.BEST,
  AudioQualityEnum.ZERO,
  AudioQualityEnum.ONE,
  AudioQualityEnum.TWO,
  AudioQualityEnum.THREE,
  AudioQualityEnum.FOUR,
  AudioQualityEnum.FIVE,
  AudioQualityEnum.SIX,
  AudioQualityEnum.SEVEN,
  AudioQualityEnum.EIGHT,
  AudioQualityEnum.NINE,
  AudioQualityEnum.TEN,
  AudioQualityEnum["320K"],
  AudioQualityEnum["256K"],
  AudioQualityEnum["224K"],
  AudioQualityEnum["192K"],
  AudioQualityEnum["160K"],
  AudioQualityEnum["128K"],
  AudioQualityEnum["96K"],
  AudioQualityEnum["64K"],
]);

export const VideoMergeOutputFormatSchema = Schema.Literals([
  VideoMergeOutputFormatEnum.MKV,
  VideoMergeOutputFormatEnum.MOV,
  VideoMergeOutputFormatEnum.MP4,
  VideoMergeOutputFormatEnum.WEBM,
  VideoMergeOutputFormatEnum.AVI,
  VideoMergeOutputFormatEnum.FLV,
]);

export const VideoCodecSchema = Schema.Literals([
  VideoCodecEnum.AV01,
  VideoCodecEnum.VP9_2,
  VideoCodecEnum.VP9,
  VideoCodecEnum.H265,
  VideoCodecEnum.H264,
  VideoCodecEnum.VP8,
  VideoCodecEnum.H263,
  VideoCodecEnum.THEORA,
]);

const StringWithAutocomplete = Schema.String;
const NumberOrInfinite = Schema.Union([Schema.Number, Schema.Literal("infinite")]);

export const BasePreferencesSchema = Schema.Struct({
  general: Schema.Struct({
    help: Schema.optional(Schema.Boolean),
    version: Schema.optional(Schema.Boolean),
    update: Schema.optional(Schema.Boolean),
    noUpdate: Schema.optional(Schema.Boolean),
    updateTo: Schema.optional(Schema.String),
    updateChannel: Schema.optional(YtdlpUpdateChannelSchema),
    ignoreErrors: Schema.optional(Schema.Boolean),
    noAbortOnError: Schema.optional(Schema.Boolean),
    abortOnError: Schema.optional(Schema.Boolean),
    listExtractors: Schema.optional(Schema.Boolean),
    extractorDescriptions: Schema.optional(Schema.Boolean),
    useExtractors: Schema.optional(Schema.String),
    defaultSearch: Schema.optional(StringWithAutocomplete),
    ignoreConfig: Schema.optional(Schema.Boolean),
    noConfigLocations: Schema.optional(Schema.Boolean),
    configLocations: Schema.optional(Schema.String),
    pluginDirs: Schema.optional(StringWithAutocomplete),
    noPluginDirs: Schema.optional(Schema.Boolean),
    flatPlaylist: Schema.optional(Schema.Boolean),
    noFlatPlaylist: Schema.optional(Schema.Boolean),
    liveFromStart: Schema.optional(Schema.Boolean),
    noLiveFromStart: Schema.optional(Schema.Boolean),
    waitForVideo: Schema.optional(Schema.String),
    noWaitForVideo: Schema.optional(Schema.Boolean),
    markWatched: Schema.optional(Schema.Boolean),
    noMarkWatched: Schema.optional(Schema.Boolean),
    color: Schema.optional(StringWithAutocomplete),
    compatOptions: Schema.optional(Schema.String),
    alias: Schema.optional(Schema.String),
    presetAlias: Schema.optional(Schema.Literals(["mp3", "aac", "mp4", "mkv", "sleep"])),
    jsRuntimes: JsRuntimeSchema,
    noJsRuntimes: Schema.optional(Schema.Boolean),
    remoteComponents: Schema.optional(Schema.Literals(["ejs:npm", "ejs:github"])),
    noRemoteComponents: Schema.optional(Schema.Boolean),
  }),

  network: Schema.optional(
    Schema.Struct({
      proxy: Schema.optional(Schema.String),
      socketTimeout: Schema.optional(Schema.Number),
      sourceAddress: Schema.optional(Schema.String),
      impersonate: Schema.optional(StringWithAutocomplete),
      listImpersonateTargets: Schema.optional(Schema.Boolean),
      forceIpv4: Schema.optional(Schema.Boolean),
      forceIpv6: Schema.optional(Schema.Boolean),
      enableFileUrls: Schema.optional(Schema.Boolean),
      userAgent: Schema.optional(Schema.String),
      referer: Schema.optional(Schema.String),
    }),
  ),

  geoRestriction: Schema.optional(
    Schema.Struct({
      geoVerificationProxy: Schema.optional(Schema.String),
      xff: Schema.optional(StringWithAutocomplete),
    }),
  ),

  videoSelection: Schema.Struct({
    playlistItems: Schema.optional(Schema.String),
    playlistReverse: Schema.optional(Schema.Boolean),
    useDownloadArchive: Schema.optional(Schema.Boolean),
    minFilesize: Schema.optional(Schema.String),
    maxFilesize: Schema.optional(Schema.String),
    date: Schema.optional(Schema.String),
    datebefore: Schema.optional(Schema.String),
    dateafter: Schema.optional(Schema.String),
    matchFilters: Schema.optional(Schema.String),
    noMatchFilters: Schema.optional(Schema.Boolean),
    breakMatchFilters: Schema.optional(Schema.String),
    noBreakMatchFilters: Schema.optional(Schema.Boolean),
    noPlaylist: Schema.Boolean,
    yesPlaylist: Schema.optional(Schema.Boolean),
    ageLimit: Schema.optional(Schema.Number),
    downloadArchive: Schema.optional(Schema.String),
    noDownloadArchive: Schema.optional(Schema.Boolean),
    maxDownloads: Schema.optional(Schema.Number),
    breakOnExisting: Schema.optional(Schema.Boolean),
    noBreakOnExisting: Schema.optional(Schema.Boolean),
    breakPerInput: Schema.optional(Schema.Boolean),
    noBreakPerInput: Schema.optional(Schema.Boolean),
    skipPlaylistAfterErrors: Schema.optional(Schema.Number),
  }),

  download: Schema.optional(
    Schema.Struct({
      concurrentFragments: Schema.optional(Schema.Number),
      limitRate: Schema.optional(Schema.String),
      throttledRate: Schema.optional(Schema.String),
      retries: Schema.optional(NumberOrInfinite),
      fileAccessRetries: Schema.optional(NumberOrInfinite),
      fragmentRetries: Schema.optional(NumberOrInfinite),
      retrySleep: Schema.optional(Schema.String),
      skipUnavailableFragments: Schema.optional(Schema.Boolean),
      abortOnUnavailableFragments: Schema.optional(Schema.Boolean),
      keepFragments: Schema.optional(Schema.Boolean),
      noKeepFragments: Schema.optional(Schema.Boolean),
      bufferSize: Schema.optional(Schema.String),
      resizeBuffer: Schema.optional(Schema.Boolean),
      noResizeBuffer: Schema.optional(Schema.Boolean),
      httpChunkSize: Schema.optional(Schema.String),
      playlistRandom: Schema.optional(Schema.Boolean),
      lazyPlaylist: Schema.optional(Schema.Boolean),
      noLazyPlaylist: Schema.optional(Schema.Boolean),
      xattrSetFilesize: Schema.optional(Schema.Boolean),
      hlsUseMpegts: Schema.optional(Schema.Boolean),
      noHlsUseMpegts: Schema.optional(Schema.Boolean),
      downloadSections: Schema.optional(Schema.String),
      downloader: Schema.optional(StringWithAutocomplete),
      downloaderArgs: Schema.optional(Schema.String),
    }),
  ),

  filesystem: Schema.Struct({
    batchFile: Schema.optional(Schema.String),
    noBatchFile: Schema.optional(Schema.Boolean),
    paths: Schema.optional(
      Schema.Struct({
        home: Schema.optional(Schema.String),
        temp: Schema.optional(Schema.String),
        output: Schema.optional(Schema.String),
        subtitles: Schema.optional(Schema.String),
        thumbnails: Schema.optional(Schema.String),
        description: Schema.optional(Schema.String),
        infojson: Schema.optional(Schema.String),
        annotations: Schema.optional(Schema.String),
        playlist: Schema.optional(Schema.String),
        pl_description: Schema.optional(Schema.String),
        pl_infojson: Schema.optional(Schema.String),
      }),
    ),
    output: Schema.String,
    outputNaPlaceholder: Schema.optional(Schema.String),
    filenameTokens: Schema.optional(Schema.Array(FilenameTokenSchema)),
    filenameSeparator: Schema.optional(FilenameSeparatorSchema),
    playlistFolder: Schema.optional(Schema.Boolean),
    restrictFilenames: Schema.Boolean,
    noRestrictFilenames: Schema.optional(Schema.Boolean),
    windowsFilenames: Schema.optional(Schema.Boolean),
    noWindowsFilenames: Schema.optional(Schema.Boolean),
    trimFilenames: Schema.optional(Schema.Number),
    noOverwrites: Schema.Boolean,
    forceOverwrites: Schema.optional(Schema.Boolean),
    noForceOverwrites: Schema.optional(Schema.Boolean),
    continue: Schema.optional(Schema.Boolean),
    noContinue: Schema.optional(Schema.Boolean),
    part: Schema.optional(Schema.Boolean),
    noPart: Schema.Boolean,
    mtime: Schema.optional(Schema.Boolean),
    noMtime: Schema.optional(Schema.Boolean),
    writeDescription: Schema.optional(Schema.Boolean),
    noWriteDescription: Schema.optional(Schema.Boolean),
    writeInfoJson: Schema.optional(Schema.Boolean),
    noWriteInfoJson: Schema.optional(Schema.Boolean),
    writePlaylistMetafiles: Schema.optional(Schema.Boolean),
    noWritePlaylistMetafiles: Schema.optional(Schema.Boolean),
    cleanInfoJson: Schema.optional(Schema.Boolean),
    noCleanInfoJson: Schema.optional(Schema.Boolean),
    writeComments: Schema.optional(Schema.Boolean),
    noWriteComments: Schema.optional(Schema.Boolean),
    loadInfoJson: Schema.optional(Schema.String),
    cookies: Schema.optional(Schema.String),
    noCookies: Schema.optional(Schema.Boolean),
    cookiesFromBrowser: Schema.optional(StringWithAutocomplete),
    noCookiesFromBrowser: Schema.optional(Schema.Boolean),
    cacheDir: Schema.optional(Schema.String),
    noCacheDir: Schema.optional(Schema.Boolean),
    rmCacheDir: Schema.optional(Schema.Boolean),
  }),

  thumbnail: Schema.optional(
    Schema.Struct({
      writeThumbnail: Schema.optional(Schema.Boolean),
      noWriteThumbnail: Schema.optional(Schema.Boolean),
      writeAllThumbnails: Schema.optional(Schema.Boolean),
      listThumbnails: Schema.optional(Schema.Boolean),
    }),
  ),

  internetShortcut: Schema.optional(
    Schema.Struct({
      writeLink: Schema.optional(Schema.Boolean),
      writeUrlLink: Schema.optional(Schema.Boolean),
      writeWeblocLink: Schema.optional(Schema.Boolean),
      writeDesktopLink: Schema.optional(Schema.Boolean),
    }),
  ),

  verbosity: Schema.optional(
    Schema.Struct({
      quiet: Schema.optional(Schema.Boolean),
      noQuiet: Schema.optional(Schema.Boolean),
      noWarnings: Schema.optional(Schema.Boolean),
      simulate: Schema.optional(Schema.Boolean),
      noSimulate: Schema.optional(Schema.Boolean),
      ignoreNoFormatsError: Schema.optional(Schema.Boolean),
      noIgnoreNoFormatsError: Schema.optional(Schema.Boolean),
      skipDownload: Schema.optional(Schema.Boolean),
      print: Schema.optional(Schema.String),
      printToFile: Schema.optional(Schema.String),
      dumpJson: Schema.optional(Schema.Boolean),
      dumpSingleJson: Schema.optional(Schema.Boolean),
      forceWriteArchive: Schema.optional(Schema.Boolean),
      newline: Schema.optional(Schema.Boolean),
      noProgress: Schema.optional(Schema.Boolean),
      progress: Schema.optional(Schema.Boolean),
      consoleTitle: Schema.optional(Schema.Boolean),
      progressTemplate: Schema.optional(Schema.String),
      progressDelta: Schema.optional(Schema.Number),
      verbose: Schema.optional(Schema.Boolean),
      dumpPages: Schema.optional(Schema.Boolean),
      writePages: Schema.optional(Schema.Boolean),
      printTraffic: Schema.optional(Schema.Boolean),
    }),
  ),

  workarounds: Schema.optional(
    Schema.Struct({
      encoding: Schema.optional(Schema.String),
      legacyServerConnect: Schema.optional(Schema.Boolean),
      noCheckCertificates: Schema.optional(Schema.Boolean),
      preferInsecure: Schema.optional(Schema.Boolean),
      addHeaders: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      bidiWorkaround: Schema.optional(Schema.Boolean),
      sleepRequests: Schema.optional(Schema.Number),
      sleepInterval: Schema.optional(Schema.Number),
      maxSleepInterval: Schema.optional(Schema.Number),
      sleepSubtitles: Schema.optional(Schema.Number),
    }),
  ),

  // NOTE: no `authentication` section. Credentials must never be persisted
  // in the preferences DB.

  sponsorblock: Schema.optional(
    Schema.Struct({
      sponsorblockMark: Schema.optional(
        Schema.Array(
          Schema.Literals([
            "sponsor",
            "intro",
            "outro",
            "selfpromo",
            "preview",
            "filler",
            "interaction",
            "music_offtopic",
            "poi_highlight",
            "chapter",
            "all",
            "hook",
            "default",
          ]),
        ),
      ),
      sponsorblockRemove: Schema.optional(
        Schema.Array(
          Schema.Literals([
            "sponsor",
            "intro",
            "outro",
            "selfpromo",
            "preview",
            "filler",
            "interaction",
            "music_offtopic",
            "all",
            "hook",
            "default",
          ]),
        ),
      ),
      sponsorblockChapterTitle: Schema.optional(Schema.String),
      noSponsorblock: Schema.optional(Schema.Boolean),
      sponsorblockApi: Schema.optional(Schema.String),
    }),
  ),

  extractor: Schema.optional(
    Schema.Struct({
      extractorRetries: Schema.optional(NumberOrInfinite),
      allowDynamicMpd: Schema.optional(Schema.Boolean),
      ignoreDynamicMpd: Schema.optional(Schema.Boolean),
      hlsSplitDiscontinuity: Schema.optional(Schema.Boolean),
      noHlsSplitDiscontinuity: Schema.optional(Schema.Boolean),
      extractorArgs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      playerClient: Schema.optional(PlayerClientSchema),
    }),
  ),
});

export type BasePreferences = typeof BasePreferencesSchema.Type;

export const AudioPreferencesSchema = Schema.Struct({
  custom: Schema.Struct({
    audioLang: Schema.optional(Schema.String),
    postProcessing: Schema.Struct({
      audioFormat: AudioFormatSchema,
      audioQuality: AudioQualitySchema,
      postprocessorArgs: Schema.optional(FFmpegAPISchema),
      keepVideo: Schema.optional(Schema.Boolean),
      noKeepVideo: Schema.optional(Schema.Boolean),
      postOverwrites: Schema.Boolean,
      noPostOverwrites: Schema.optional(Schema.Boolean),
      embedThumbnail: Schema.Boolean,
      noEmbedThumbnail: Schema.optional(Schema.Boolean),
      embedMetadata: Schema.Boolean,
      noEmbedMetadata: Schema.optional(Schema.Boolean),
      embedChapters: Schema.Boolean,
      noEmbedChapters: Schema.optional(Schema.Boolean),
      embedInfoJson: Schema.optional(Schema.Boolean),
      noEmbedInfoJson: Schema.optional(Schema.Boolean),
      parseMetadata: Schema.optional(Schema.String),
      replaceInMetadata: Schema.optional(Schema.String),
      xattrs: Schema.optional(Schema.Boolean),
      concatPlaylist: Schema.optional(Schema.Literals(["never", "always", "multi_video"])),
      fixup: Schema.optional(Schema.Literals(["never", "warn", "detect_or_warn", "force"])),
      ffmpegLocation: Schema.optional(Schema.String),
      exec: Schema.optional(Schema.String),
      noExec: Schema.optional(Schema.Boolean),
      splitChapters: Schema.optional(Schema.Boolean),
      noSplitChapters: Schema.optional(Schema.Boolean),
      removeChapters: Schema.optional(Schema.String),
      noRemoveChapters: Schema.optional(Schema.Boolean),
      forceKeyframesAtCuts: Schema.optional(Schema.Boolean),
      noForceKeyframesAtCuts: Schema.optional(Schema.Boolean),
      usePostprocessor: Schema.optional(Schema.String),
    }),
  }),
});

export type AudioPreferences = typeof AudioPreferencesSchema.Type;

export const VideoPreferencesSchema = Schema.Struct({
  custom: Schema.Struct({
    videoFormat: Schema.Struct({
      format: Schema.String,
      audioLang: Schema.optional(Schema.String),
      formatSort: Schema.Struct({
        enabled: Schema.Boolean,
        hasVid: Schema.optional(Schema.Boolean),
        hasAud: Schema.optional(Schema.Boolean),
        iePref: Schema.optional(Schema.String),
        lang: Schema.optional(Schema.String),
        quality: Schema.optional(Schema.String),
        source: Schema.optional(Schema.String),
        proto: Schema.optional(
          Schema.Literals(["https", "http", "m3u8_native", "m3u8", "dash", "ftp", "ftps"]),
        ),
        vcodec: VideoCodecSchema,
        vcodecEnabled: Schema.optional(Schema.Boolean),
        acodec: Schema.optional(
          Schema.NullOr(
            Schema.Literals([
              FormatSortAudioCodecEnum.FLAC,
              FormatSortAudioCodecEnum.ALAC,
              FormatSortAudioCodecEnum.WAV,
              FormatSortAudioCodecEnum.AIFF,
              FormatSortAudioCodecEnum.OPUS,
              FormatSortAudioCodecEnum.VORBIS,
              FormatSortAudioCodecEnum.AAC,
              FormatSortAudioCodecEnum.MP4A,
              FormatSortAudioCodecEnum.MP3,
              FormatSortAudioCodecEnum.AC4,
              FormatSortAudioCodecEnum.EAC3,
              FormatSortAudioCodecEnum.AC3,
              FormatSortAudioCodecEnum.DTS,
            ]),
          ),
        ),
        vext: Schema.optional(Schema.Literals(["mp4", "mov", "webm", "flv"])),
        aext: Schema.optional(Schema.Literals(["m4a", "aac", "mp3", "ogg", "opus", "webm"])),
        ext: Schema.optional(Schema.String),
        filesize: Schema.optional(Schema.Number),
        fsApprox: Schema.optional(Schema.Number),
        height: Schema.optional(Schema.Number),
        width: Schema.optional(Schema.Number),
        res: Schema.optional(Schema.Number),
        fps: Schema.optional(Schema.NullOr(Schema.Number)),
        hdr: Schema.optional(
          Schema.NullOr(
            Schema.Literals([
              FormatSortHdrEnum.DV,
              FormatSortHdrEnum.HDR12,
              FormatSortHdrEnum.HDR10_PLUS,
              FormatSortHdrEnum.HDR10,
              FormatSortHdrEnum.HLG,
              FormatSortHdrEnum.SDR,
            ]),
          ),
        ),
        preferSmallest: Schema.optional(Schema.Boolean),
        order: Schema.optional(Schema.Array(FormatSortFieldSchema)),
        channels: Schema.optional(Schema.Number),
        tbr: Schema.optional(Schema.Number),
        vbr: Schema.optional(Schema.Number),
        abr: Schema.optional(Schema.Number),
        br: Schema.optional(Schema.Number),
        asr: Schema.optional(Schema.Number),
      }),
      formatSortReset: Schema.optional(Schema.Boolean),
      formatSortForce: Schema.optional(Schema.Boolean),
      noFormatSortForce: Schema.optional(Schema.Boolean),
      videoMultistreams: Schema.optional(Schema.Boolean),
      noVideoMultistreams: Schema.optional(Schema.Boolean),
      audioMultistreams: Schema.optional(Schema.Boolean),
      noAudioMultistreams: Schema.optional(Schema.Boolean),
      preferFreeFormats: Schema.optional(Schema.Boolean),
      noPreferFreeFormats: Schema.optional(Schema.Boolean),
      checkFormats: Schema.optional(Schema.Boolean),
      checkAllFormats: Schema.optional(Schema.Boolean),
      noCheckFormats: Schema.optional(Schema.Boolean),
      listFormats: Schema.optional(Schema.Boolean),
      mergeOutputFormat: VideoMergeOutputFormatSchema,
    }),

    subtitle: Schema.optional(
      Schema.Struct({
        writeSubs: Schema.optional(Schema.Boolean),
        noWriteSubs: Schema.optional(Schema.Boolean),
        writeAutoSubs: Schema.optional(Schema.Boolean),
        noWriteAutoSubs: Schema.optional(Schema.Boolean),
        listSubs: Schema.optional(Schema.Boolean),
        subFormat: Schema.optional(Schema.Literals(["best", "srt", "ass", "vtt"])),
        subLangs: Schema.optional(Schema.String),
      }),
    ),

    postProcessing: Schema.Struct({
      remuxVideo: Schema.optional(
        Schema.Literals([
          "avi",
          "flv",
          "gif",
          "mkv",
          "mov",
          "mp4",
          "webm",
          "aac",
          "aiff",
          "alac",
          "flac",
          "m4a",
          "mka",
          "mp3",
          "ogg",
          "opus",
          "vorbis",
          "wav",
        ]),
      ),
      recodeVideo: Schema.optional(
        Schema.Literals([
          "avi",
          "flv",
          "gif",
          "mkv",
          "mov",
          "mp4",
          "webm",
          "aac",
          "aiff",
          "alac",
          "flac",
          "m4a",
          "mka",
          "mp3",
          "ogg",
          "opus",
          "vorbis",
          "wav",
        ]),
      ),
      postProcessorArgs: FFmpegAPISchema,
      keepVideo: Schema.optional(Schema.Boolean),
      noKeepVideo: Schema.optional(Schema.Boolean),
      postOverwrites: Schema.Boolean,
      noPostOverwrites: Schema.optional(Schema.Boolean),
      embedSubs: Schema.Boolean,
      noEmbedSubs: Schema.optional(Schema.Boolean),
      embedThumbnail: Schema.Boolean,
      noEmbedThumbnail: Schema.optional(Schema.Boolean),
      embedMetadata: Schema.Boolean,
      noEmbedMetadata: Schema.optional(Schema.Boolean),
      embedChapters: Schema.Boolean,
      noEmbedChapters: Schema.optional(Schema.Boolean),
      embedInfoJson: Schema.optional(Schema.Boolean),
      noEmbedInfoJson: Schema.optional(Schema.Boolean),
      parseMetadata: Schema.optional(Schema.String),
      replaceInMetadata: Schema.optional(Schema.String),
      xattrs: Schema.optional(Schema.Boolean),
      concatPlaylist: Schema.optional(Schema.Literals(["never", "always", "multi_video"])),
      fixup: Schema.optional(Schema.Literals(["never", "warn", "detect_or_warn", "force"])),
      ffmpegLocation: Schema.optional(Schema.String),
      exec: Schema.optional(Schema.String),
      noExec: Schema.optional(Schema.Boolean),
      convertSubs: Schema.optional(Schema.Literals(["ass", "lrc", "srt", "vtt", "none"])),
      convertThumbnails: Schema.optional(Schema.Literals(["jpg", "png", "webp", "none"])),
      splitChapters: Schema.optional(Schema.Boolean),
      noSplitChapters: Schema.optional(Schema.Boolean),
      removeChapters: Schema.optional(Schema.String),
      noRemoveChapters: Schema.optional(Schema.Boolean),
      forceKeyframesAtCuts: Schema.optional(Schema.Boolean),
      noForceKeyframesAtCuts: Schema.optional(Schema.Boolean),
      usePostprocessor: Schema.optional(Schema.String),
    }),
  }),
});

export type VideoPreferences = typeof VideoPreferencesSchema.Type;
