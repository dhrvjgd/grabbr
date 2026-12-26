import { AudioFormatEnum, AudioQualityEnum } from "@grabbr/shared/ytdlp";

export const AUDIO_FORMATS = [
  {
    value: AudioFormatEnum.FLAC,
    name: "FLAC",
    fullName: "Free Lossless Audio Codec",
    size: "Large",
    quality: "Lossless",
    compatibility: "Most devices and players",
  },
  {
    value: AudioFormatEnum.ALAC,
    name: "ALAC",
    fullName: "Apple Lossless Audio Codec",
    size: "Large",
    quality: "Lossless",
    compatibility: "Apple devices and modern players",
  },
  {
    value: AudioFormatEnum.WAV,
    name: "WAV",
    fullName: "Waveform Audio File Format",
    size: "Very Large",
    quality: "Lossless",
    compatibility: "Plays everywhere",
  },
  {
    value: AudioFormatEnum.OPUS,
    name: "OPUS",
    fullName: "Opus Audio Codec",
    size: "Very Small",
    quality: "Very High",
    compatibility: "Modern players and browsers",
  },
  {
    value: AudioFormatEnum.M4A,
    name: "M4A",
    fullName: "MPEG-4 Audio",
    size: "Small",
    quality: "Very High",
    compatibility: "Plays everywhere",
  },
  {
    value: AudioFormatEnum.MP3,
    name: "MP3",
    fullName: "MPEG Audio Layer III",
    size: "Small",
    quality: "Good",
    compatibility: "Plays everywhere",
  },
  {
    value: AudioFormatEnum.VORBIS,
    name: "VORBIS",
    fullName: "Ogg Vorbis",
    size: "Small",
    quality: "High",
    compatibility: "VLC and modern players",
  },
] as const;

export const AUDIO_QUALITIES: readonly {
  readonly value: AudioQualityEnum;
  readonly name: string;
}[] = [
  { value: AudioQualityEnum["320K"], name: "320K" },
  { value: AudioQualityEnum["256K"], name: "256K" },
  { value: AudioQualityEnum["224K"], name: "224K" },
  { value: AudioQualityEnum["192K"], name: "192K" },
  { value: AudioQualityEnum["160K"], name: "160K" },
  { value: AudioQualityEnum["128K"], name: "128K" },
  { value: AudioQualityEnum["96K"], name: "96K" },
  { value: AudioQualityEnum["64K"], name: "64K" },
];
