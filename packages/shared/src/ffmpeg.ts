import { Schema } from "effect";

export const FFmpegTargetEnum = {
  FFMPEG: "ffmpeg:",
  MERGER_FFMPEG: "Merger+ffmpeg:",
  EXTRACT_AUDIO_FFMPEG: "ExtractAudio+ffmpeg:",
  EMBED_THUMBNAIL_FFMPEG: "EmbedThumbnail+ffmpeg:",
  EMBED_SUBTITLE_FFMPEG: "EmbedSubtitle+ffmpeg:",
  VIDEO_REMUXER_FFMPEG: "VideoRemuxer+ffmpeg:",
  VIDEO_CONVERTOR_FFMPEG: "VideoConvertor+ffmpeg:",
} as const;
export type FFmpegTargetEnum = (typeof FFmpegTargetEnum)[keyof typeof FFmpegTargetEnum];

export const FFmpegEncoderEnum = {
  CPU: "cpu",
  NVIDIA: "nvenc",
  AMD: "amf",
  INTEL: "qsv",
  VIDEOTOOLBOX: "videotoolbox",
  VAAPI: "vaapi",
} as const;
export type FFmpegEncoderEnum = (typeof FFmpegEncoderEnum)[keyof typeof FFmpegEncoderEnum];

export const FFmpegVCodecCPUEnum = {
  LIBX264: "libx264",
  LIBX265: "libx265",
  LIBSVTAV1: "libsvtav1",
} as const;
export type FFmpegVCodecCPUEnum = (typeof FFmpegVCodecCPUEnum)[keyof typeof FFmpegVCodecCPUEnum];

export const FFmpegVCodecNVIDIAEnum = {
  H264_NVENC: "h264_nvenc",
  HEVC_NVENC: "hevc_nvenc",
  AV1_NVENC: "av1_nvenc",
} as const;
export type FFmpegVCodecNVIDIAEnum =
  (typeof FFmpegVCodecNVIDIAEnum)[keyof typeof FFmpegVCodecNVIDIAEnum];

export const FFmpegVCodecAMFEnum = {
  H264_AMF: "h264_amf",
  HEVC_AMF: "hevc_amf",
  AV1_AMF: "av1_amf",
} as const;
export type FFmpegVCodecAMFEnum = (typeof FFmpegVCodecAMFEnum)[keyof typeof FFmpegVCodecAMFEnum];

export const FFmpegVCodecQSVEnum = {
  H264_QSV: "h264_qsv",
  HEVC_QSV: "hevc_qsv",
  AV1_QSV: "av1_qsv",
} as const;
export type FFmpegVCodecQSVEnum = (typeof FFmpegVCodecQSVEnum)[keyof typeof FFmpegVCodecQSVEnum];

export const FFmpegVCodecVideoToolboxEnum = {
  H264_VIDEOTOOLBOX: "h264_videotoolbox",
  HEVC_VIDEOTOOLBOX: "hevc_videotoolbox",
} as const;
export type FFmpegVCodecVideoToolboxEnum =
  (typeof FFmpegVCodecVideoToolboxEnum)[keyof typeof FFmpegVCodecVideoToolboxEnum];

export const FFmpegVCodecVAAPIEnum = {
  H264_VAAPI: "h264_vaapi",
  HEVC_VAAPI: "hevc_vaapi",
  AV1_VAAPI: "av1_vaapi",
} as const;
export type FFmpegVCodecVAAPIEnum =
  (typeof FFmpegVCodecVAAPIEnum)[keyof typeof FFmpegVCodecVAAPIEnum];

export const FFmpegACodecEnum = {
  AAC: "aac",
  LIBMP3LAME: "libmp3lame",
  LIBOPUS: "libopus",
  LIBVORBIS: "libvorbis",
  FLAC: "flac",
  COPY: "copy",
} as const;
export type FFmpegACodecEnum = (typeof FFmpegACodecEnum)[keyof typeof FFmpegACodecEnum];

export const FFmpegPresetCPUEnum = {
  ULTRAFAST: "ultrafast",
  SUPERFAST: "superfast",
  VERYFAST: "veryfast",
  FASTER: "faster",
  FAST: "fast",
  MEDIUM: "medium",
  SLOW: "slow",
  SLOWER: "slower",
  VERYSLOW: "veryslow",
} as const;
export type FFmpegPresetCPUEnum = (typeof FFmpegPresetCPUEnum)[keyof typeof FFmpegPresetCPUEnum];

export const FFmpegPresetNVENCEnum = {
  P1: "p1",
  P2: "p2",
  P3: "p3",
  P4: "p4",
  P5: "p5",
  P6: "p6",
  P7: "p7",
} as const;
export type FFmpegPresetNVENCEnum =
  (typeof FFmpegPresetNVENCEnum)[keyof typeof FFmpegPresetNVENCEnum];

export const FFmpegPresetAMFEnum = {
  speed: "speed",
  balanced: "balanced",
  quality: "quality",
} as const;
export type FFmpegPresetAMFEnum = (typeof FFmpegPresetAMFEnum)[keyof typeof FFmpegPresetAMFEnum];

export const FFmpegPresetQSVEnum = {
  veryfast: "veryfast",
  faster: "faster",
  fast: "fast",
  medium: "medium",
  slow: "slow",
} as const;
export type FFmpegPresetQSVEnum = (typeof FFmpegPresetQSVEnum)[keyof typeof FFmpegPresetQSVEnum];

export const FFmpegTargetSchema = Schema.Literals([
  FFmpegTargetEnum.FFMPEG,
  FFmpegTargetEnum.MERGER_FFMPEG,
  FFmpegTargetEnum.EXTRACT_AUDIO_FFMPEG,
  FFmpegTargetEnum.EMBED_THUMBNAIL_FFMPEG,
  FFmpegTargetEnum.EMBED_SUBTITLE_FFMPEG,
  FFmpegTargetEnum.VIDEO_REMUXER_FFMPEG,
  FFmpegTargetEnum.VIDEO_CONVERTOR_FFMPEG,
]);

export const FFmpegEncoderSchema = Schema.Literals([
  FFmpegEncoderEnum.CPU,
  FFmpegEncoderEnum.NVIDIA,
  FFmpegEncoderEnum.AMD,
  FFmpegEncoderEnum.INTEL,
  FFmpegEncoderEnum.VIDEOTOOLBOX,
  FFmpegEncoderEnum.VAAPI,
]);

export const FFmpegVCodecCPUSchema = Schema.Literals([
  FFmpegVCodecCPUEnum.LIBX264,
  FFmpegVCodecCPUEnum.LIBX265,
  FFmpegVCodecCPUEnum.LIBSVTAV1,
]);

export const FFmpegVCodecNVIDIASchema = Schema.Literals([
  FFmpegVCodecNVIDIAEnum.H264_NVENC,
  FFmpegVCodecNVIDIAEnum.HEVC_NVENC,
  FFmpegVCodecNVIDIAEnum.AV1_NVENC,
]);

export const FFmpegVCodecAMFSchema = Schema.Literals([
  FFmpegVCodecAMFEnum.H264_AMF,
  FFmpegVCodecAMFEnum.HEVC_AMF,
  FFmpegVCodecAMFEnum.AV1_AMF,
]);

export const FFmpegVCodecQSVSchema = Schema.Literals([
  FFmpegVCodecQSVEnum.H264_QSV,
  FFmpegVCodecQSVEnum.HEVC_QSV,
  FFmpegVCodecQSVEnum.AV1_QSV,
]);

export const FFmpegVCodecVideoToolboxSchema = Schema.Literals([
  FFmpegVCodecVideoToolboxEnum.H264_VIDEOTOOLBOX,
  FFmpegVCodecVideoToolboxEnum.HEVC_VIDEOTOOLBOX,
]);

export const FFmpegVCodecVAAPISchema = Schema.Literals([
  FFmpegVCodecVAAPIEnum.H264_VAAPI,
  FFmpegVCodecVAAPIEnum.HEVC_VAAPI,
  FFmpegVCodecVAAPIEnum.AV1_VAAPI,
]);

export const FFmpegACodecSchema = Schema.Literals([
  FFmpegACodecEnum.AAC,
  FFmpegACodecEnum.LIBMP3LAME,
  FFmpegACodecEnum.LIBOPUS,
  FFmpegACodecEnum.LIBVORBIS,
  FFmpegACodecEnum.FLAC,
  FFmpegACodecEnum.COPY,
]);

export const FFmpegPresetCPUSchema = Schema.Literals([
  FFmpegPresetCPUEnum.ULTRAFAST,
  FFmpegPresetCPUEnum.SUPERFAST,
  FFmpegPresetCPUEnum.VERYFAST,
  FFmpegPresetCPUEnum.FASTER,
  FFmpegPresetCPUEnum.FAST,
  FFmpegPresetCPUEnum.MEDIUM,
  FFmpegPresetCPUEnum.SLOW,
  FFmpegPresetCPUEnum.SLOWER,
  FFmpegPresetCPUEnum.VERYSLOW,
]);

export const FFmpegPresetNVENCSchema = Schema.Literals([
  FFmpegPresetNVENCEnum.P1,
  FFmpegPresetNVENCEnum.P2,
  FFmpegPresetNVENCEnum.P3,
  FFmpegPresetNVENCEnum.P4,
  FFmpegPresetNVENCEnum.P5,
  FFmpegPresetNVENCEnum.P6,
  FFmpegPresetNVENCEnum.P7,
]);

export const FFmpegPresetAMFSchema = Schema.Literals([
  FFmpegPresetAMFEnum.speed,
  FFmpegPresetAMFEnum.balanced,
  FFmpegPresetAMFEnum.quality,
]);

export const FFmpegPresetQSVSchema = Schema.Literals([
  FFmpegPresetQSVEnum.veryfast,
  FFmpegPresetQSVEnum.faster,
  FFmpegPresetQSVEnum.fast,
  FFmpegPresetQSVEnum.medium,
  FFmpegPresetQSVEnum.slow,
]);

export const FFmpegAPISchema = Schema.Struct({
  enabled: Schema.Boolean,
  keepHdr: Schema.optional(Schema.Boolean),
  target: FFmpegTargetSchema,
  audioCodec: FFmpegACodecSchema,
  encoder: FFmpegEncoderSchema,
  [FFmpegEncoderEnum.CPU]: Schema.Struct({
    videoCodec: FFmpegVCodecCPUSchema,
    preset: FFmpegPresetCPUSchema,
    crf: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 51 })),
  }),
  [FFmpegEncoderEnum.NVIDIA]: Schema.Struct({
    videoCodec: FFmpegVCodecNVIDIASchema,
    preset: FFmpegPresetNVENCSchema,
    cq: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 51 })),
  }),
  [FFmpegEncoderEnum.AMD]: Schema.Struct({
    videoCodec: FFmpegVCodecAMFSchema,
    preset: FFmpegPresetAMFSchema,
    qp: Schema.Int.check(Schema.isBetween({ minimum: -1, maximum: 51 })),
  }),
  [FFmpegEncoderEnum.INTEL]: Schema.Struct({
    videoCodec: FFmpegVCodecQSVSchema,
    preset: FFmpegPresetQSVSchema,
    globalQuality: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 51 })),
  }),
  [FFmpegEncoderEnum.VIDEOTOOLBOX]: Schema.optional(
    Schema.Struct({
      videoCodec: FFmpegVCodecVideoToolboxSchema,
      quality: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    }),
  ),
  [FFmpegEncoderEnum.VAAPI]: Schema.optional(
    Schema.Struct({
      videoCodec: FFmpegVCodecVAAPISchema,
      qp: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 51 })),
    }),
  ),
});

export type FFmpegAPI = typeof FFmpegAPISchema.Type;

export const DEFAULT_VIDEOTOOLBOX_CONFIG = {
  videoCodec: FFmpegVCodecVideoToolboxEnum.H264_VIDEOTOOLBOX,
  quality: 65,
} as const;

export const DEFAULT_VAAPI_CONFIG = {
  videoCodec: FFmpegVCodecVAAPIEnum.H264_VAAPI,
  qp: 20,
} as const;

export type VideoCodecFamily = "h264" | "hevc" | "av1" | "vp9" | "other";

export const videoCodecFamily = (codec: string): VideoCodecFamily => {
  const lower = codec.toLowerCase();
  if (lower.includes("264") || lower.includes("avc")) return "h264";
  if (lower.includes("265") || lower.includes("hevc")) return "hevc";
  if (lower.includes("av1") || lower.includes("av01") || lower.includes("svtav1")) return "av1";
  if (lower.includes("vp9")) return "vp9";
  return "other";
};

export interface ContainerCompatibility {
  readonly videoFamilies: ReadonlyArray<VideoCodecFamily>;
  readonly audioCodecs: ReadonlyArray<FFmpegACodecEnum>;
  readonly subtitleCodec: "mov_text" | "copy" | "webvtt" | null;
  readonly faststart: boolean;
}

export const CONTAINER_COMPATIBILITY: Record<string, ContainerCompatibility> = {
  mp4: {
    videoFamilies: ["h264", "hevc", "av1"],
    audioCodecs: [
      FFmpegACodecEnum.AAC,
      FFmpegACodecEnum.LIBMP3LAME,
      FFmpegACodecEnum.LIBOPUS,
      FFmpegACodecEnum.COPY,
    ],
    subtitleCodec: "mov_text",
    faststart: true,
  },
  mov: {
    videoFamilies: ["h264", "hevc"],
    audioCodecs: [FFmpegACodecEnum.AAC, FFmpegACodecEnum.LIBMP3LAME, FFmpegACodecEnum.COPY],
    subtitleCodec: "mov_text",
    faststart: true,
  },
  mkv: {
    videoFamilies: ["h264", "hevc", "av1", "vp9", "other"],
    audioCodecs: [
      FFmpegACodecEnum.AAC,
      FFmpegACodecEnum.LIBMP3LAME,
      FFmpegACodecEnum.LIBOPUS,
      FFmpegACodecEnum.LIBVORBIS,
      FFmpegACodecEnum.FLAC,
      FFmpegACodecEnum.COPY,
    ],
    subtitleCodec: "copy",
    faststart: false,
  },
  webm: {
    videoFamilies: ["av1", "vp9"],
    audioCodecs: [FFmpegACodecEnum.LIBOPUS, FFmpegACodecEnum.LIBVORBIS, FFmpegACodecEnum.COPY],
    subtitleCodec: "webvtt",
    faststart: false,
  },
  avi: {
    videoFamilies: ["h264", "other"],
    audioCodecs: [FFmpegACodecEnum.LIBMP3LAME, FFmpegACodecEnum.AAC, FFmpegACodecEnum.COPY],
    subtitleCodec: null,
    faststart: false,
  },
  flv: {
    videoFamilies: ["h264"],
    audioCodecs: [FFmpegACodecEnum.AAC, FFmpegACodecEnum.LIBMP3LAME, FFmpegACodecEnum.COPY],
    subtitleCodec: null,
    faststart: false,
  },
};

export const getContainerCompatibility = (container?: string): ContainerCompatibility => {
  const key = (container ?? "mkv").toLowerCase();
  return CONTAINER_COMPATIBILITY[key] ?? CONTAINER_COMPATIBILITY["mkv"]!;
};

export const validateContainerCodecPair = (
  container: string | undefined,
  videoCodec: string,
  audioCodec: FFmpegACodecEnum,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  if (!container) return { ok: true };
  const compat = CONTAINER_COMPATIBILITY[container.toLowerCase()];
  if (!compat) return { ok: true };

  const family = videoCodecFamily(videoCodec);
  if (!compat.videoFamilies.includes(family)) {
    const allowed = compat.videoFamilies.map((f) => f.toUpperCase()).join(", ");
    return {
      ok: false,
      reason: `${container.toUpperCase()} does not support ${videoCodec}. Use ${allowed}, or switch the container to MKV.`,
    };
  }
  if (!compat.audioCodecs.includes(audioCodec)) {
    const allowed = compat.audioCodecs.join(", ");
    return {
      ok: false,
      reason: `${container.toUpperCase()} does not support ${audioCodec} audio. Use ${allowed}, or switch the container to MKV.`,
    };
  }
  return { ok: true };
};

export const getSelectedVideoCodec = (ppa: FFmpegAPI): string => {
  switch (ppa.encoder) {
    case FFmpegEncoderEnum.CPU:
      return ppa[FFmpegEncoderEnum.CPU].videoCodec;
    case FFmpegEncoderEnum.NVIDIA:
      return ppa[FFmpegEncoderEnum.NVIDIA].videoCodec;
    case FFmpegEncoderEnum.AMD:
      return ppa[FFmpegEncoderEnum.AMD].videoCodec;
    case FFmpegEncoderEnum.INTEL:
      return ppa[FFmpegEncoderEnum.INTEL].videoCodec;
    case FFmpegEncoderEnum.VIDEOTOOLBOX:
      return (ppa[FFmpegEncoderEnum.VIDEOTOOLBOX] ?? DEFAULT_VIDEOTOOLBOX_CONFIG).videoCodec;
    case FFmpegEncoderEnum.VAAPI:
      return (ppa[FFmpegEncoderEnum.VAAPI] ?? DEFAULT_VAAPI_CONFIG).videoCodec;
  }
};

export const mapProbeAudioCodec = (codec?: string): FFmpegACodecEnum | "other" => {
  const lower = (codec ?? "").toLowerCase();
  if (!lower) return "other";
  if (lower.includes("aac") || lower === "mp4a") return FFmpegACodecEnum.AAC;
  if (lower.includes("mp3") || lower.includes("mp3lame")) return FFmpegACodecEnum.LIBMP3LAME;
  if (lower.includes("opus")) return FFmpegACodecEnum.LIBOPUS;
  if (lower.includes("vorbis")) return FFmpegACodecEnum.LIBVORBIS;
  if (lower.includes("flac")) return FFmpegACodecEnum.FLAC;
  return "other";
};

export const isAudioCodecCompatibleWithContainer = (container: string, codec?: string): boolean => {
  const compat = CONTAINER_COMPATIBILITY[container.toLowerCase()];
  if (!compat) return true;
  const mapped = mapProbeAudioCodec(codec);
  if (mapped === "other") return container.toLowerCase() === "mkv";
  return compat.audioCodecs.includes(mapped);
};

export const isVideoCodecCompatibleWithContainer = (container: string, codec?: string): boolean => {
  const compat = CONTAINER_COMPATIBILITY[container.toLowerCase()];
  if (!compat) return true;
  const family = videoCodecFamily(codec ?? "");
  return compat.videoFamilies.includes(family);
};

export const getDefaultAudioCodecForContainer = (container: string): FFmpegACodecEnum => {
  const key = container.toLowerCase();
  if (key === "webm") return FFmpegACodecEnum.LIBOPUS;
  return FFmpegACodecEnum.AAC;
};

export const getDefaultVideoCodecForContainer = (container: string): string => {
  const key = container.toLowerCase();
  if (key === "webm") return "libvpx-vp9";
  return FFmpegVCodecCPUEnum.LIBX264;
};
