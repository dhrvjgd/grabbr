import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { FFmpegEncoderEnum, FFmpegVCodecCPUEnum } from "@grabbr/shared/ffmpeg";
import { DefaultPreferences, withByPath } from "@grabbr/shared/preferences";
import {
  AudioFormatEnum,
  AudioQualityEnum,
  PlayerClientEnum,
  VideoCodecEnum,
  VideoMergeOutputFormatEnum,
} from "@grabbr/shared/ytdlp";

import { buildDownloadArgs } from "../src/lib/ytdlp-args.ts";

describe("yt-dlp argument builder", () => {
  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const ffmpegPath = "/usr/bin/ffmpeg";

  test("builds audio best preset args", () => {
    const prefs = withByPath(DefaultPreferences, "base.filesystem.output", "/tmp/downloads");
    const args = buildDownloadArgs(url, prefs, ffmpegPath);

    expect(args.slice(0, 9)).toEqual([
      "--print",
      "before_dl:before_dl:%(title)s|%(thumbnail)s|%(duration)s|%(filesize,filesize_approx)s",
      "--print",
      "after_move:after_move:%(filepath)s",
      "--ffmpeg-location",
      ffmpegPath,
      "--newline",
      "--progress",
      "--progress-template",
    ]);
    expect(args[9]).toBe(
      "download:progress:%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
    );
    expect(args).toContain("--output");
    expect(args).toContain(join("/tmp/downloads", "%(title)s.%(ext)s"));
    expect(args).toContain("--extract-audio");
    expect(args).toContain("--audio-format");
    expect(args).toContain(AudioFormatEnum.MP3);
    expect(args[args.length - 1]).toBe(url);
  });

  test("builds audio custom args respecting quality and thumbnail format matrices", () => {
    let prefs = withByPath(DefaultPreferences, "audio.preset", "custom");
    prefs = withByPath(prefs, "audio.custom.postProcessing.audioFormat", AudioFormatEnum.WAV);
    prefs = withByPath(prefs, "audio.custom.postProcessing.audioQuality", AudioQualityEnum["320K"]);

    const wavArgs = buildDownloadArgs(url, prefs, ffmpegPath);
    expect(wavArgs).toContain(AudioFormatEnum.WAV);
    // WAV does not support bitrate quality or thumbnail embedding
    expect(wavArgs[wavArgs.indexOf("--audio-quality") + 1]).toBe("0");
    expect(wavArgs).not.toContain("--embed-thumbnail");

    prefs = withByPath(prefs, "audio.custom.postProcessing.audioFormat", AudioFormatEnum.OPUS);
    const opusArgs = buildDownloadArgs(url, prefs, ffmpegPath);
    expect(opusArgs[opusArgs.indexOf("--audio-quality") + 1]).toBe("320K");
    expect(opusArgs).toContain("--embed-thumbnail");
  });

  test("builds video custom args with format sorting and post-processor encoding", () => {
    let prefs = withByPath(DefaultPreferences, "type", "video");
    prefs = withByPath(prefs, "video.preset", "custom");
    prefs = withByPath(
      prefs,
      "video.custom.videoFormat.mergeOutputFormat",
      VideoMergeOutputFormatEnum.MKV,
    );
    prefs = withByPath(prefs, "video.custom.videoFormat.formatSort.enabled", true);
    prefs = withByPath(prefs, "video.custom.videoFormat.formatSort.vcodec", VideoCodecEnum.H265);
    prefs = withByPath(prefs, "video.custom.postProcessing.postProcessorArgs.enabled", true);
    prefs = withByPath(
      prefs,
      "video.custom.postProcessing.postProcessorArgs.encoder",
      FFmpegEncoderEnum.CPU,
    );
    prefs = withByPath(
      prefs,
      "video.custom.postProcessing.postProcessorArgs.cpu.videoCodec",
      FFmpegVCodecCPUEnum.LIBX265,
    );
    prefs = withByPath(prefs, "video.custom.postProcessing.postProcessorArgs.cpu.crf", 20);

    const args = buildDownloadArgs(url, prefs, ffmpegPath);
    const sortIdx = args.indexOf("--format-sort");
    expect(sortIdx).toBeGreaterThan(-1);
    expect(args[sortIdx + 1]).toBe("vcodec:h265");

    const ppIdx = args.indexOf("--postprocessor-args");
    expect(ppIdx).toBeGreaterThan(-1);
    expect(args[ppIdx + 1]).toBe("ffmpeg:-c:a aac -c:v libx265 -preset ultrafast -crf 20");
  });

  test("adds youtube player_client extractor arg only for non-default spoof clients", () => {
    const spoofed = withByPath(
      DefaultPreferences,
      "base.extractor.playerClient",
      PlayerClientEnum.TV_SIMPLY,
    );
    const spoofedArgs = buildDownloadArgs(url, spoofed, ffmpegPath);
    const idx = spoofedArgs.indexOf("--extractor-args");
    expect(idx).toBeGreaterThan(-1);
    expect(spoofedArgs[idx + 1]).toBe(`youtube:player_client=${PlayerClientEnum.TV_SIMPLY}`);

    const defaulted = withByPath(
      DefaultPreferences,
      "base.extractor.playerClient",
      PlayerClientEnum.DEFAULT,
    );
    expect(buildDownloadArgs(url, defaulted, ffmpegPath)).not.toContain("--extractor-args");
    expect(buildDownloadArgs(url, DefaultPreferences, ffmpegPath)).not.toContain(
      "--extractor-args",
    );
  });

  test("formats bundled bun path when bunPath option is provided", () => {
    const args = buildDownloadArgs(url, DefaultPreferences, ffmpegPath, {
      bunPath: "/opt/Grabbr/bin/bun",
    });
    const idx = args.indexOf("--js-runtimes");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("bun:/opt/Grabbr/bin/bun");
  });
});
