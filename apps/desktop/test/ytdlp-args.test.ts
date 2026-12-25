import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import {
  FFmpegACodecEnum,
  FFmpegEncoderEnum,
  FFmpegPresetNVENCEnum,
  FFmpegTargetEnum,
  FFmpegVCodecCPUEnum,
} from "@grabbr/shared/ffmpeg";
import { DefaultPreferences, withByPath } from "@grabbr/shared/preferences";
import {
  AudioFormatEnum,
  AudioQualityEnum,
  FormatSortAudioCodecEnum,
  FormatSortFieldEnum,
  FormatSortHdrEnum,
  PlayerClientEnum,
  VideoCodecEnum,
  VideoMergeOutputFormatEnum,
} from "@grabbr/shared/ytdlp";

import {
  buildBaseArgs,
  buildDownloadArgs,
  buildFormatSortValue,
  buildPostProcessorArgs,
  buildReencodeFfmpegArgs,
  computeCopyOutputTemplate,
  resolveConflictingFlags,
} from "../src/main/lib/ytdlp-args.ts";

describe("yt-dlp argument builder", () => {
  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const ffmpegPath = "/usr/bin/ffmpeg";

  test("builds audio best preset args with embedded thumbnail", () => {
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
    expect(args).not.toContain("--no-part");
    expect(args).toContain("--extract-audio");
    expect(args).toContain("--audio-format");
    expect(args).toContain(AudioFormatEnum.MP3);
    expect(args).toContain("--embed-thumbnail");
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

  test("builds video best preset args with --write-subs and --embed-subs", () => {
    const prefs = withByPath(DefaultPreferences, "type", "video");
    const args = buildDownloadArgs(url, prefs, ffmpegPath);

    expect(args).toContain("--write-subs");
    expect(args).toContain("--embed-subs");
  });

  test("builds video custom args with format sorting, subs, and scoped post-processor encoding", () => {
    let prefs = withByPath(DefaultPreferences, "type", "video");
    prefs = withByPath(prefs, "video.preset", "custom");
    prefs = withByPath(prefs, "video.custom.videoFormat.format", "bv[height<=1080]+ba/best");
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
    expect(args[args.indexOf("--format") + 1]).toBe("bv[height<=1080]+ba/b[height<=1080]/best");
    expect(args).toContain("--write-subs");
    expect(args).toContain("--embed-subs");

    const sortIdx = args.indexOf("--format-sort");
    expect(sortIdx).toBeGreaterThan(-1);
    expect(args[sortIdx + 1]).toBe("vcodec:h265");

    expect(args[args.indexOf("--recode-video") + 1]).toBe("mkv");

    const ppValues = args.flatMap((arg, idx) =>
      arg === "--postprocessor-args" ? [args[idx + 1]!] : [],
    );
    expect(ppValues).toEqual([
      "Merger+ffmpeg:-c:a aac -c:v libx265 -preset medium -crf 20",
      "VideoConvertor+ffmpeg:-c:a aac -c:v libx265 -preset medium -crf 20",
    ]);
  });

  test("skips subtitle embedding on unsupported video containers and formats AMF qp flags", () => {
    let prefs = withByPath(DefaultPreferences, "type", "video");
    prefs = withByPath(prefs, "video.preset", "custom");
    prefs = withByPath(
      prefs,
      "video.custom.videoFormat.mergeOutputFormat",
      VideoMergeOutputFormatEnum.AVI,
    );
    const aviArgs = buildDownloadArgs(url, prefs, ffmpegPath);
    expect(aviArgs).not.toContain("--embed-subs");
    expect(aviArgs).not.toContain("--write-subs");

    const amfArgs = buildPostProcessorArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.AMD,
        [FFmpegEncoderEnum.AMD]: {
          ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs[
            FFmpegEncoderEnum.AMD
          ],
          qp: 22,
        },
      },
      FFmpegTargetEnum.MERGER_FFMPEG,
    );
    expect(amfArgs).toBe(
      "Merger+ffmpeg:-c:a aac -c:v h264_amf -quality balanced -rc cqp -qp_i 22 -qp_p 22",
    );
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

  test("formats bundled node path and paths.output when provided", () => {
    const prefs = withByPath(DefaultPreferences, "base.filesystem.paths", {
      output: "/tmp/alt-home",
    });
    const args = buildDownloadArgs(url, prefs, ffmpegPath, {
      nodePath: "/opt/Grabbr/grabbr",
    });
    const idx = args.indexOf("--js-runtimes");
    expect(idx).toBeGreaterThan(-1);
    expect(args[idx + 1]).toBe("node:/opt/Grabbr/grabbr");
    expect(args[args.indexOf("--paths") + 1]).toBe("home:/tmp/alt-home");
  });

  test("buildBaseArgs maps network, download, cookies, and sponsorblock flags", () => {
    const args = buildBaseArgs({
      ...DefaultPreferences.base,
      network: { proxy: "http://127.0.0.1:8080", forceIpv4: true },
      download: {
        concurrentFragments: 4,
        limitRate: "2M",
        retries: "infinite",
        downloadSections: "*01:00-02:00",
      },
      filesystem: {
        ...DefaultPreferences.base.filesystem,
        cookies: "/tmp/cookies.txt",
        cookiesFromBrowser: "firefox",
      },
      sponsorblock: {
        sponsorblockMark: ["sponsor", "intro"],
        sponsorblockRemove: ["selfpromo"],
      },
    });

    expect(args).toContain("--proxy");
    expect(args).toContain("http://127.0.0.1:8080");
    expect(args).toContain("--force-ipv4");
    expect(args).toContain("--concurrent-fragments");
    expect(args).toContain("4");
    expect(args).toContain("--limit-rate");
    expect(args).toContain("2M");
    expect(args).toContain("--retries");
    expect(args).toContain("infinite");
    expect(args).toContain("--download-sections");
    expect(args).toContain("*01:00-02:00");
    expect(args).toContain("--cookies");
    expect(args).toContain("/tmp/cookies.txt");
    expect(args).toContain("--cookies-from-browser");
    expect(args).toContain("firefox");
    expect(args).toContain("--sponsorblock-mark");
    expect(args).toContain("sponsor,intro");
    expect(args).toContain("--sponsorblock-remove");
    expect(args).toContain("selfpromo");
  });

  test("buildFormatSortValue supports expanded criteria, priority order, and omits empty sort", () => {
    expect(
      buildFormatSortValue({
        enabled: true,
        vcodec: VideoCodecEnum.AV01,
        vcodecEnabled: true,
        acodec: FormatSortAudioCodecEnum.OPUS,
        fps: 60,
        hdr: FormatSortHdrEnum.HDR10,
        preferSmallest: true,
        order: [
          FormatSortFieldEnum.RES,
          FormatSortFieldEnum.VCODEC,
          FormatSortFieldEnum.ACODEC,
          FormatSortFieldEnum.FPS,
          FormatSortFieldEnum.HDR,
          FormatSortFieldEnum.SIZE,
        ],
      }),
    ).toBe("res,vcodec:av01,acodec:opus,fps:60,hdr:HDR10,+size,+br");

    expect(
      buildFormatSortValue({
        enabled: true,
        vcodec: VideoCodecEnum.H264,
        vcodecEnabled: false,
        acodec: null,
        fps: null,
        hdr: FormatSortHdrEnum.SDR,
        preferSmallest: false,
      }),
    ).toBe("hdr:SDR");

    expect(
      buildFormatSortValue({
        enabled: true,
        vcodec: VideoCodecEnum.H264,
        vcodecEnabled: false,
        preferSmallest: true,
        order: [
          FormatSortFieldEnum.SIZE,
          FormatSortFieldEnum.RES,
          FormatSortFieldEnum.VCODEC,
          FormatSortFieldEnum.ACODEC,
          FormatSortFieldEnum.FPS,
          FormatSortFieldEnum.HDR,
        ],
      }),
    ).toBe("+size,+br");

    expect(
      buildFormatSortValue({
        enabled: true,
        vcodec: VideoCodecEnum.VP9,
        vcodecEnabled: true,
        lang: "en",
      }),
    ).toBe("lang,vcodec:vp9");

    let defaultCustomPrefs = withByPath(DefaultPreferences, "type", "video");
    defaultCustomPrefs = withByPath(defaultCustomPrefs, "video.preset", "custom");
    expect(buildDownloadArgs(url, defaultCustomPrefs, ffmpegPath)).not.toContain("--format-sort");

    const acodecOnlyPrefs = withByPath(
      defaultCustomPrefs,
      "video.custom.videoFormat.formatSort.acodec",
      FormatSortAudioCodecEnum.OPUS,
    );
    const acodecArgs = buildDownloadArgs(url, acodecOnlyPrefs, ffmpegPath);
    expect(acodecArgs[acodecArgs.indexOf("--format-sort") + 1]).toBe("acodec:opus");

    let emptySortPrefs = withByPath(DefaultPreferences, "type", "video");
    emptySortPrefs = withByPath(emptySortPrefs, "video.preset", "custom");
    emptySortPrefs = withByPath(emptySortPrefs, "video.custom.videoFormat.formatSort", {
      enabled: true,
      vcodec: VideoCodecEnum.H264,
      vcodecEnabled: false,
      acodec: null,
      fps: null,
      hdr: null,
      preferSmallest: false,
    });
    expect(buildDownloadArgs(url, emptySortPrefs, ffmpegPath)).not.toContain("--format-sort");

    expect(
      buildFormatSortValue({
        enabled: false,
        vcodec: VideoCodecEnum.H264,
      }),
    ).toBe("");
  });

  test("resolveConflictingFlags drops positive forms when the --no- form is present", () => {
    expect(
      resolveConflictingFlags(["--embed-thumbnail", "--no-embed-thumbnail", "--embed-metadata"]),
    ).toEqual(["--no-embed-thumbnail", "--embed-metadata"]);
    expect(resolveConflictingFlags(["--progress", "--no-progress"])).toEqual(["--no-progress"]);
    expect(resolveConflictingFlags(["--embed-thumbnail"])).toEqual(["--embed-thumbnail"]);

    const prefs = withByPath(
      withByPath(
        structuredClone(DefaultPreferences),
        "audio.custom.postProcessing.noEmbedThumbnail",
        true,
      ),
      "audio.custom.postProcessing.embedThumbnail",
      true,
    );
    const customPrefs = withByPath(prefs, "audio.preset", "custom" as const);
    const args = buildDownloadArgs(
      "https://www.youtube.com/watch?v=x",
      customPrefs,
      "/mock/ffmpeg",
    );
    expect(args).toContain("--no-embed-thumbnail");
    expect(args).not.toContain("--embed-thumbnail");
  });

  test("playlist URLs drop --no-playlist while single videos keep it", () => {
    const prefs = withByPath(structuredClone(DefaultPreferences), "type", "video" as const);
    expect(prefs.base.videoSelection.noPlaylist).toBe(true);

    const playlistArgs = buildDownloadArgs(
      "https://www.youtube.com/playlist?list=PL123abc",
      prefs,
      "/mock/ffmpeg",
    );
    expect(playlistArgs).not.toContain("--no-playlist");

    const watchArgs = buildDownloadArgs(
      "https://www.youtube.com/watch?v=abc123&list=PL123abc",
      prefs,
      "/mock/ffmpeg",
    );
    expect(watchArgs).toContain("--no-playlist");
  });

  test("custom yt-dlp args replace all Grabbr preferences while preserving telemetry and overrides", () => {
    let customPrefs = withByPath(DefaultPreferences, "type", "video");
    customPrefs = withByPath(customPrefs, "video.preset", "custom");
    customPrefs = withByPath(customPrefs, "video.custom.videoFormat.formatSort.enabled", true);
    customPrefs = withByPath(
      customPrefs,
      "video.custom.postProcessing.postProcessorArgs.enabled",
      true,
    );
    customPrefs = withByPath(customPrefs, "base.filesystem.output", "/tmp/grabbr-out");
    customPrefs = withByPath(customPrefs, "base.filesystem.cookies", "/tmp/cookies.txt");
    customPrefs = withByPath(
      customPrefs,
      "base.extractor.playerClient",
      PlayerClientEnum.TV_SIMPLY,
    );
    customPrefs = withByPath(
      customPrefs,
      "base.general.customArgs",
      '--concurrent-fragments 4 --sub-langs "en.*,ja"',
    );

    const args = buildDownloadArgs(url, customPrefs, ffmpegPath, {
      nodePath: "/opt/Grabbr/grabbr",
    });
    expect(args).toContain("--ffmpeg-location");
    expect(args).toContain("--js-runtimes");
    expect(args).toContain("--paths");
    expect(args).toContain("home:/tmp/grabbr-out");
    expect(args).not.toContain("--no-overwrites");
    expect(args).not.toContain("--restrict-filenames");
    expect(args).not.toContain("--no-playlist");
    expect(args).not.toContain("--cookies");
    expect(args).not.toContain("--extractor-args");
    expect(args).not.toContain("--format-sort");
    expect(args).not.toContain("--recode-video");
    expect(args).not.toContain("--postprocessor-args");
    expect(args).not.toContain("--embed-subs");
    expect(args.slice(-5)).toEqual(["--concurrent-fragments", "4", "--sub-langs", "en.*,ja", url]);

    const overridePrefs = withByPath(
      customPrefs,
      "base.general.customArgs",
      "-o /custom/%(title)s.%(ext)s --no-js-runtimes --js-runtimes deno --js-runtimes=bun --ffmpeg-location /alt/ffmpeg",
    );
    const overrideArgs = buildDownloadArgs(url, overridePrefs, ffmpegPath, {
      nodePath: "/opt/Grabbr/grabbr",
    });
    expect(overrideArgs).not.toContain("--paths");
    expect(overrideArgs).not.toContain("--no-js-runtimes");
    expect(overrideArgs).not.toContain("deno");
    expect(overrideArgs).not.toContain("--js-runtimes=bun");
    expect(overrideArgs.filter((arg) => arg === "--js-runtimes")).toHaveLength(1);
    expect(overrideArgs[overrideArgs.indexOf("--js-runtimes") + 1]).toBe("node:/opt/Grabbr/grabbr");
    expect(overrideArgs.filter((arg) => arg === "--ffmpeg-location")).toHaveLength(1);
    expect(overrideArgs[overrideArgs.indexOf("--ffmpeg-location") + 1]).toBe("/alt/ffmpeg");

    const onlyJsRuntimePrefs = withByPath(
      customPrefs,
      "base.general.customArgs",
      "--js-runtimes deno --no-js-runtimes",
    );
    const fallbackArgs = buildDownloadArgs(url, onlyJsRuntimePrefs, ffmpegPath, {
      nodePath: "/opt/Grabbr/grabbr",
    });
    expect(fallbackArgs).toContain("--no-overwrites");
    expect(fallbackArgs).not.toContain("deno");
    expect(fallbackArgs).not.toContain("--no-js-runtimes");
    expect(fallbackArgs[fallbackArgs.indexOf("--js-runtimes") + 1]).toBe("node:/opt/Grabbr/grabbr");

    const nvencCopy = buildPostProcessorArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        audioCodec: FFmpegACodecEnum.COPY,
        encoder: FFmpegEncoderEnum.NVIDIA,
        [FFmpegEncoderEnum.NVIDIA]: {
          ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs[
            FFmpegEncoderEnum.NVIDIA
          ],
          preset: FFmpegPresetNVENCEnum.P5,
          cq: 24,
        },
      },
      FFmpegTargetEnum.VIDEO_CONVERTOR_FFMPEG,
    );
    expect(nvencCopy).toBe(
      "VideoConvertor+ffmpeg:-c:a copy -c:v h264_nvenc -preset p4 -rc vbr -cq 24 -b:v 0",
    );

    const hevcMp4 = buildPostProcessorArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.CPU,
        [FFmpegEncoderEnum.CPU]: {
          ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs[
            FFmpegEncoderEnum.CPU
          ],
          videoCodec: FFmpegVCodecCPUEnum.LIBX265,
          crf: 16,
        },
      },
      FFmpegTargetEnum.MERGER_FFMPEG,
      "mp4",
    );
    expect(hevcMp4).toBe("Merger+ffmpeg:-c:a aac -c:v libx265 -preset slow -crf 16 -tag:v hvc1");

    const hevcLossless = buildPostProcessorArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.CPU,
        [FFmpegEncoderEnum.CPU]: {
          ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs[
            FFmpegEncoderEnum.CPU
          ],
          videoCodec: FFmpegVCodecCPUEnum.LIBX265,
          crf: 0,
        },
      },
      FFmpegTargetEnum.MERGER_FFMPEG,
      "mp4",
    );
    expect(hevcLossless).toBe(
      "Merger+ffmpeg:-c:a aac -c:v libx265 -preset slow -x265-params lossless=1 -tag:v hvc1",
    );

    const nvencLossless = buildPostProcessorArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.NVIDIA,
        [FFmpegEncoderEnum.NVIDIA]: {
          ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs[
            FFmpegEncoderEnum.NVIDIA
          ],
          cq: 0,
        },
      },
      FFmpegTargetEnum.MERGER_FFMPEG,
    );
    expect(nvencLossless).toBe("Merger+ffmpeg:-c:a aac -c:v h264_nvenc -preset p6 -tune lossless");
  });

  test("adds --no-quiet unless suppressed in custom args and applies --force-overwrites on overwrite", () => {
    const defaultArgs = buildDownloadArgs(url, DefaultPreferences, ffmpegPath);
    expect(defaultArgs).toContain("--no-quiet");
    expect(defaultArgs).toContain("--no-overwrites");
    expect(defaultArgs).not.toContain("--force-overwrites");

    const overwriteArgs = buildDownloadArgs(url, DefaultPreferences, ffmpegPath, {
      overwrite: true,
    });
    expect(overwriteArgs).toContain("--force-overwrites");
    expect(overwriteArgs).not.toContain("--no-overwrites");
    expect(overwriteArgs).not.toContain("--no-force-overwrites");

    const quietCustom = withByPath(
      DefaultPreferences,
      "base.general.customArgs",
      "--quiet -w --no-force-overwrites",
    );
    const quietArgs = buildDownloadArgs(url, quietCustom, ffmpegPath, { overwrite: true });
    expect(quietArgs).not.toContain("--no-quiet");
    expect(quietArgs).not.toContain("-w");
    expect(quietArgs).not.toContain("--no-force-overwrites");
    expect(quietArgs).toContain("--force-overwrites");
  });

  test("computeCopyOutputTemplate picks the next free name and escapes % signs", () => {
    const input = join("/tmp/dl", "100% Video.mp4");
    const existing = new Set([input, join("/tmp/dl", "100% Video (2).mp4")]);
    const template = computeCopyOutputTemplate(input, (p) => existing.has(p));
    expect(template).toBe(join("/tmp/dl", "100%% Video (3).%(ext)s"));

    const args = buildDownloadArgs(url, DefaultPreferences, ffmpegPath, {
      outputTemplate: template,
    });
    expect(args.filter((a) => a === "--output")).toHaveLength(1);
    expect(args[args.indexOf("--output") + 1]).toBe(template);
    expect(args).not.toContain("--force-overwrites");
  });

  test("skips yt-dlp re-encode args when keepHdr is false and builds conditional HDR-to-SDR ffmpeg args", () => {
    let prefs = withByPath(DefaultPreferences, "type", "video");
    prefs = withByPath(prefs, "video.preset", "custom");
    prefs = withByPath(prefs, "video.custom.postProcessing.postProcessorArgs.enabled", true);
    prefs = withByPath(prefs, "video.custom.postProcessing.postProcessorArgs.keepHdr", false);

    const ytArgs = buildDownloadArgs(url, prefs, ffmpegPath);
    expect(ytArgs).not.toContain("--postprocessor-args");
    expect(ytArgs).not.toContain("--recode-video");

    const hdrArgs = buildReencodeFfmpegArgs(prefs.video.custom.postProcessing.postProcessorArgs, {
      inputPath: "/tmp/in.mp4",
      outputPath: "/tmp/out.mp4",
      containerFormat: "mp4",
      convertHdrToSdr: true,
      hasAttachedPic: true,
    });
    expect(hdrArgs).toContain("-filter:v:0");
    expect(hdrArgs).toContain("bt709");
    expect(hdrArgs).toContain("attached_pic");
    expect(hdrArgs).toContain("-c:v:1");

    const sdrArgs = buildReencodeFfmpegArgs(prefs.video.custom.postProcessing.postProcessorArgs, {
      inputPath: "/tmp/in.mp4",
      outputPath: "/tmp/out.mp4",
      containerFormat: "mp4",
      convertHdrToSdr: false,
    });
    expect(sdrArgs).not.toContain("-filter:v:0");
    expect(sdrArgs).not.toContain("bt709");
    expect(sdrArgs).not.toContain("attached_pic");

    // Lossless must stay lossless even when converting HDR to SDR (never emit `-rc vbr -cq 0`).
    const nvencLosslessHdr = buildReencodeFfmpegArgs(
      {
        ...prefs.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.NVIDIA,
        [FFmpegEncoderEnum.NVIDIA]: {
          ...prefs.video.custom.postProcessing.postProcessorArgs[FFmpegEncoderEnum.NVIDIA],
          cq: 0,
        },
      },
      {
        inputPath: "/tmp/in.mp4",
        outputPath: "/tmp/out.mp4",
        containerFormat: "mp4",
        convertHdrToSdr: true,
      },
    );
    expect(nvencLosslessHdr).toContain("-tune");
    expect(nvencLosslessHdr).toContain("lossless");
    expect(nvencLosslessHdr).not.toContain("-cq");
  });
});
