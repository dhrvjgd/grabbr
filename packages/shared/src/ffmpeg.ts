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
} as const;
export type FFmpegEncoderEnum = (typeof FFmpegEncoderEnum)[keyof typeof FFmpegEncoderEnum];

export const FFmpegVCodecCPUEnum = {
  LIBX264: "libx264",
  LIBX265: "libx265",
} as const;
export type FFmpegVCodecCPUEnum = (typeof FFmpegVCodecCPUEnum)[keyof typeof FFmpegVCodecCPUEnum];

export const FFmpegVCodecNVIDIAEnum = {
  H264_NVENC: "h264_nvenc",
  HEVC_NVENC: "hevc_nvenc",
} as const;
export type FFmpegVCodecNVIDIAEnum =
  (typeof FFmpegVCodecNVIDIAEnum)[keyof typeof FFmpegVCodecNVIDIAEnum];

export const FFmpegVCodecAMFEnum = {
  H264_AMF: "h264_amf",
  HEVC_AMF: "hevc_amf",
} as const;
export type FFmpegVCodecAMFEnum = (typeof FFmpegVCodecAMFEnum)[keyof typeof FFmpegVCodecAMFEnum];

export const FFmpegVCodecQSVEnum = {
  H264_QSV: "h264_qsv",
  HEVC_QSV: "hevc_qsv",
} as const;
export type FFmpegVCodecQSVEnum = (typeof FFmpegVCodecQSVEnum)[keyof typeof FFmpegVCodecQSVEnum];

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
]);

export const FFmpegVCodecCPUSchema = Schema.Literals([
  FFmpegVCodecCPUEnum.LIBX264,
  FFmpegVCodecCPUEnum.LIBX265,
]);

export const FFmpegVCodecNVIDIASchema = Schema.Literals([
  FFmpegVCodecNVIDIAEnum.H264_NVENC,
  FFmpegVCodecNVIDIAEnum.HEVC_NVENC,
]);

export const FFmpegVCodecAMFSchema = Schema.Literals([
  FFmpegVCodecAMFEnum.H264_AMF,
  FFmpegVCodecAMFEnum.HEVC_AMF,
]);

export const FFmpegVCodecQSVSchema = Schema.Literals([
  FFmpegVCodecQSVEnum.H264_QSV,
  FFmpegVCodecQSVEnum.HEVC_QSV,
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
});

export type FFmpegAPI = typeof FFmpegAPISchema.Type;
