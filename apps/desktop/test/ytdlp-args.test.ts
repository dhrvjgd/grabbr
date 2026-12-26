import { describe, expect, test } from "bun:test";
import { join, sep } from "node:path";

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
  applyDownloadOverrides,
  buildBaseArgs,
  buildDownloadArgs,
  buildFormatSortValue,
  buildPostProcessorArgs,
  buildReencodeFfmpegArgs,
  computeCopyOutputLocation,
  computeCopyOutputTemplate,
  formatDownloadCommandPreview,
  resolveConflictingFlags,
} from "../src/main/lib/ytdlp-args.ts";

describe("yt-dlp argument builder", () => {
  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const ffmpegPath = "/usr/bin/ffmpeg";

  test("builds default audio args matching best quality MP3 with embedded thumbnail", () => {
    const prefs = withByPath(DefaultPreferences, "base.filesystem.output", "/tmp/downloads");
    const args = buildDownloadArgs(url, prefs, ffmpegPath);

    expect(args.slice(0, 9)).toEqual([
      "--print",
      'before_dl:before_dl:{"title":%(title|null)j,"thumbnail":%(thumbnail|null)j,"duration":%(duration|null)j,"filesize":%(filesize,filesize_approx|null)j,"playlistIndex":%(playlist_index|null)j,"playlistCount":%(n_entries,playlist_count|null)j}',
      "--print",
      "after_move:after_move:%(filepath)j",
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
    expect(args).toContain(
      join("/tmp/downloads", "%(playlist_title&{}/|)s%(playlist_index&{} - |)s%(title)s.%(ext)s"),
    );
    expect(args).not.toContain("--no-part");
    expect(args).toContain("--extract-audio");
    expect(args).toContain("--audio-format");
    expect(args).toContain(AudioFormatEnum.MP3);
    expect(args).toContain("--embed-thumbnail");
    expect(args[args.length - 1]).toBe(url);
  });

  test("builds audio custom args respecting quality and thumbnail format matrices", () => {
    let prefs = withByPath(
      DefaultPreferences,
      "audio.custom.postProcessing.audioFormat",
      AudioFormatEnum.WAV,
    );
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

  test("builds default video args with --embed-subs and no-keep-subs without --write-subs", () => {
    const prefs = withByPath(DefaultPreferences, "type", "video");
    const args = buildDownloadArgs(url, prefs, ffmpegPath);

    expect(args).not.toContain("--write-subs");
    expect(args).toContain("--embed-subs");
    expect(args).toContain("--compat-options");
    expect(args[args.indexOf("--compat-options") + 1]).toBe("no-keep-subs");
  });

  test("builds video custom args with format sorting, subs, and scoped post-processor encoding", () => {
    let prefs = withByPath(DefaultPreferences, "type", "video");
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
    expect(args).not.toContain("--write-subs");
    expect(args).toContain("--embed-subs");
    expect(args[args.indexOf("--compat-options") + 1]).toBe("no-keep-subs");

    const sortIdx = args.indexOf("--format-sort");
    expect(sortIdx).toBeGreaterThan(-1);
    expect(args[sortIdx + 1]).toBe("vcodec:h265");

    expect(args[args.indexOf("--recode-video") + 1]).toBe("mkv");

    const ppValues = args.flatMap((arg, idx) =>
      arg === "--postprocessor-args" ? [args[idx + 1]!] : [],
    );
    expect(ppValues).toEqual([
      "Merger+ffmpeg:-c:a aac -c:v:0 libx265 -preset medium -crf 20",
      "VideoConvertor+ffmpeg:-c:a aac -c:v:0 libx265 -preset medium -crf 20",
    ]);
  });

  test("skips subtitle embedding on unsupported video containers and formats AMF qp flags", () => {
    let prefs = withByPath(DefaultPreferences, "type", "video");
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
      "Merger+ffmpeg:-c:a aac -c:v:0 h264_amf -quality balanced -rc cqp -qp_i 22 -qp_p 22 -qp_b 22",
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
    expect(buildDownloadArgs(url, defaultCustomPrefs, ffmpegPath)).not.toContain("--format-sort");

    const acodecOnlyPrefs = withByPath(
      defaultCustomPrefs,
      "video.custom.videoFormat.formatSort.acodec",
      FormatSortAudioCodecEnum.OPUS,
    );
    const acodecArgs = buildDownloadArgs(url, acodecOnlyPrefs, ffmpegPath);
    expect(acodecArgs[acodecArgs.indexOf("--format-sort") + 1]).toBe("acodec:opus");

    let emptySortPrefs = withByPath(DefaultPreferences, "type", "video");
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
    const args = buildDownloadArgs("https://www.youtube.com/watch?v=x", prefs, "/mock/ffmpeg");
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
      "VideoConvertor+ffmpeg:-c:a copy -c:v:0 h264_nvenc -preset p4 -rc vbr -cq 24 -b:v 0",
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
    expect(hevcMp4).toBe(
      "Merger+ffmpeg:-c:a aac -c:v:0 libx265 -preset slow -crf 16 -tag:v:0 hvc1 -movflags +faststart",
    );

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
      "Merger+ffmpeg:-c:a aac -c:v:0 libx265 -preset slow -x265-params lossless=1 -tag:v:0 hvc1 -movflags +faststart",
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
    expect(nvencLossless).toBe(
      "Merger+ffmpeg:-c:a aac -c:v:0 h264_nvenc -preset p6 -tune lossless",
    );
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

  test("escapes %, preserves parenthesized titles, handles --, playlists, VideoToolbox, VAAPI, AV1, and HDR fallbacks", async () => {
    const { buildHdrToSdrFilter, validateReencodeSettings } =
      await import("../src/main/lib/ytdlp-args.ts");

    // Percent sign in output directory must be escaped for yt-dlp templates, and path joining must not rewrite "/" inside %(...{}/|)s.
    const pctPrefs = withByPath(DefaultPreferences, "base.filesystem.output", "/tmp/100% media");
    const pctArgs = buildDownloadArgs(url, pctPrefs, ffmpegPath);
    const pctOutput = pctArgs[pctArgs.indexOf("--output") + 1] ?? "";
    expect(pctOutput).toContain(`/tmp/100%% media${sep}`);
    expect(pctOutput).toContain("%(playlist_title&{}/|)s");

    // Song (2024).mp4 must not strip "(2024)".
    const yearPath = join("/tmp/dl", "Song (2024).mp4");
    expect(computeCopyOutputTemplate(yearPath, (p) => p === yearPath)).toBe(
      join("/tmp/dl", "Song (2024) (2).%(ext)s"),
    );

    // resolveConflictingFlags stops at --.
    expect(resolveConflictingFlags(["--embed-thumbnail", "--", "--no-embed-thumbnail"])).toEqual([
      "--embed-thumbnail",
      "--",
      "--no-embed-thumbnail",
    ]);

    // HLG and untagged HDR inputs get proper zscale fallbacks.
    expect(buildHdrToSdrFilter({ inputTransfer: "arib-std-b67" })).toContain("npl=203");
    const untagged = buildHdrToSdrFilter({
      hasColorPrimaries: false,
      hasColorSpace: false,
      hasColorTransfer: false,
    });
    expect(untagged).toContain("pin=bt2020");
    expect(untagged).toContain("min=bt2020nc");
    expect(untagged).toContain("tin=smpte2084");

    // VideoToolbox, VAAPI, CPU AV1, and libx264 yuv420p.
    const h264Args = buildPostProcessorArgs(
      DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
      FFmpegTargetEnum.MERGER_FFMPEG,
      "mp4",
    );
    expect(h264Args).toContain("-pix_fmt yuv420p");
    expect(h264Args).toContain("-movflags +faststart");

    const av1Cpu = buildPostProcessorArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.CPU,
        cpu: { videoCodec: "libsvtav1" as never, crf: 24, preset: "medium" as never },
      },
      FFmpegTargetEnum.MERGER_FFMPEG,
      "mkv",
    );
    expect(av1Cpu).toContain("-c:v:0 libsvtav1");

    const vtArgs = buildPostProcessorArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.VIDEOTOOLBOX,
        videotoolbox: { videoCodec: "hevc_videotoolbox" as never, quality: 65 },
      },
      FFmpegTargetEnum.MERGER_FFMPEG,
      "mp4",
    );
    expect(vtArgs).toContain("-c:v:0 hevc_videotoolbox -q:v 65 -tag:v:0 hvc1");

    const vaapiArgs = buildReencodeFfmpegArgs(
      {
        ...DefaultPreferences.video.custom.postProcessing.postProcessorArgs,
        encoder: FFmpegEncoderEnum.VAAPI,
        vaapi: { videoCodec: "h264_vaapi" as never, qp: 22 },
      },
      {
        inputPath: "/tmp/in.mkv",
        outputPath: "/tmp/out.mkv",
        containerFormat: "mkv",
        vaapiDevice: "/dev/dri/renderD128",
      },
    );
    expect(vaapiArgs).toContain("-vaapi_device");
    expect(vaapiArgs).toContain("/dev/dri/renderD128");
    expect(vaapiArgs).toContain("format=nv12,hwupload");

    // remuxVideo container mismatch fails validation cleanly.
    let mismatchPrefs = withByPath(DefaultPreferences, "type", "video");
    mismatchPrefs = withByPath(
      mismatchPrefs,
      "video.custom.postProcessing.postProcessorArgs.enabled",
      true,
    );
    mismatchPrefs = withByPath(mismatchPrefs, "video.custom.postProcessing.remuxVideo", "webm");
    expect(validateReencodeSettings(mismatchPrefs).ok).toBe(false);

    // Command preview redacts proxy credentials.
    const credPrefs = withByPath(DefaultPreferences, "base.network", {
      proxy: "http://alice:pw@proxy:8080",
    });
    const preview = formatDownloadCommandPreview(url, credPrefs, ffmpegPath);
    expect(preview).not.toContain(":pw@");
    expect(preview).toContain("[redacted]");

    // SponsorBlock defaults to off and applies both mark and remove when configured.
    const defaultVideoSb = buildDownloadArgs(
      url,
      withByPath(DefaultPreferences, "type", "video"),
      ffmpegPath,
    );
    expect(defaultVideoSb).not.toContain("--sponsorblock-mark");
    expect(defaultVideoSb).not.toContain("--sponsorblock-remove");

    const sbBase = withByPath(DefaultPreferences, "base.sponsorblock", {
      sponsorblockMark: ["intro"],
      sponsorblockRemove: ["sponsor"],
    });
    const videoSbArgs = buildDownloadArgs(url, withByPath(sbBase, "type", "video"), ffmpegPath);
    expect(videoSbArgs).toContain("--sponsorblock-mark");
    expect(videoSbArgs).toContain("--sponsorblock-remove");
  });

  test("stages temp files via --paths temp with relative --output and respects overrides", () => {
    const prefs = withByPath(DefaultPreferences, "base.filesystem.output", "/tmp/downloads");
    const stagedArgs = buildDownloadArgs(url, prefs, ffmpegPath, {
      tempDir: "/tmp/downloads/.grabbr-tmp/job-1",
    });
    expect(stagedArgs.filter((a) => a === "--paths")).toHaveLength(2);
    expect(stagedArgs).toContain("home:/tmp/downloads");
    expect(stagedArgs).toContain("temp:/tmp/downloads/.grabbr-tmp/job-1");
    expect(stagedArgs[stagedArgs.indexOf("--output") + 1]).toBe(
      "%(playlist_title&{}/|)s%(playlist_index&{} - |)s%(title)s.%(ext)s",
    );

    const withHomePrefs = withByPath(prefs, "base.filesystem.paths", {
      home: "/tmp/custom-home",
    });
    const withHomeArgs = buildDownloadArgs(url, withHomePrefs, ffmpegPath, {
      tempDir: "/tmp/custom-home/.grabbr-tmp/job-2",
    });
    expect(withHomeArgs.filter((a) => a === "home:/tmp/custom-home")).toHaveLength(1);
    expect(withHomeArgs).toContain("temp:/tmp/custom-home/.grabbr-tmp/job-2");
    expect(withHomeArgs[withHomeArgs.indexOf("--output") + 1]).toBe(
      "%(playlist_title&{}/|)s%(playlist_index&{} - |)s%(title)s.%(ext)s",
    );

    const withTempPrefs = withByPath(prefs, "base.filesystem.paths", {
      temp: "/tmp/user-temp",
    });
    const withTempArgs = buildDownloadArgs(url, withTempPrefs, ffmpegPath, {
      tempDir: "/tmp/downloads/.grabbr-tmp/job-3",
    });
    expect(withTempArgs).toContain("temp:/tmp/user-temp");
    expect(withTempArgs).not.toContain("temp:/tmp/downloads/.grabbr-tmp/job-3");

    const dlDir = join("/tmp", "dl");
    const existingPath = join(dlDir, "100% Video.mp4");
    const copy = computeCopyOutputLocation(existingPath, (p) => p === existingPath);
    expect(copy).toEqual({
      homeDir: dlDir,
      relativeTemplate: "100%% Video (2).%(ext)s",
    });
    const copyArgs = buildDownloadArgs(url, withHomePrefs, ffmpegPath, {
      homeDir: copy.homeDir,
      tempDir: "/tmp/dl/.grabbr-tmp/job-4",
      outputTemplate: copy.relativeTemplate,
    });
    expect(copyArgs).toContain(`home:${dlDir}`);
    expect(copyArgs).not.toContain("home:/tmp/custom-home");
    expect(copyArgs).toContain("temp:/tmp/dl/.grabbr-tmp/job-4");
    expect(copyArgs[copyArgs.indexOf("--output") + 1]).toBe("100%% Video (2).%(ext)s");

    expect(formatDownloadCommandPreview(url, prefs, ffmpegPath)).not.toContain(".grabbr-tmp");
  });

  test("applies playlistFolder, audioLang, clipLabel, and per-download overrides cleanly", () => {
    const basePrefs = withByPath(DefaultPreferences, "base.filesystem.output", "/tmp/downloads");
    const flatPrefs = withByPath(basePrefs, "base.filesystem.playlistFolder", false);
    const flatArgs = buildDownloadArgs(url, flatPrefs, ffmpegPath);
    expect(flatArgs[flatArgs.indexOf("--output") + 1]).toBe(
      join("/tmp/downloads", "%(playlist_index&{} - |)s%(title)s.%(ext)s"),
    );

    // Override never mutates saved preferences and clears conflicting --no-* flags.
    let restrictivePrefs = withByPath(basePrefs, "base.general.noLiveFromStart", true);
    restrictivePrefs = withByPath(
      restrictivePrefs,
      "video.custom.postProcessing.noEmbedSubs",
      true,
    );
    restrictivePrefs = withByPath(
      restrictivePrefs,
      "video.custom.postProcessing.noForceKeyframesAtCuts",
      true,
    );
    restrictivePrefs = withByPath(restrictivePrefs, "video.custom.subtitle", {
      noWriteSubs: true,
      noWriteAutoSubs: true,
    });

    const overridden = applyDownloadOverrides(restrictivePrefs, {
      type: "video",
      videoFormat: "bv[height<=720]+ba/b[height<=720]/best",
      mergeOutputFormat: VideoMergeOutputFormatEnum.MKV,
      audioLang: "en-US",
      subtitleMode: "embed",
      writeAutoSubs: true,
      subLangs: "en, es, en",
      convertSubs: "srt",
      clipStart: "1:10",
      clipEnd: "2:30",
      forceKeyframesAtCuts: true,
      liveFromStart: true,
      playlistFolder: false,
    });
    expect(overridden.error).toBeUndefined();
    expect(overridden.clipLabel).toBe("01-10 to 02-30");
    // Original preferences remain untouched.
    expect(restrictivePrefs.type).toBe("audio");
    expect(restrictivePrefs.base.general.noLiveFromStart).toBe(true);
    expect(restrictivePrefs.base.download?.downloadSections).toBeUndefined();

    const args = buildDownloadArgs(url, overridden.prefs, ffmpegPath, {
      clipLabel: overridden.clipLabel,
      tempDir: "/tmp/downloads/.grabbr-tmp/job-9",
    });
    expect(args).toContain("--live-from-start");
    expect(args).not.toContain("--no-live-from-start");
    expect(args[args.indexOf("--format") + 1]).toBe(
      "bv[height<=720]+(ba[language=en-US]/ba)/b[height<=720][language=en-US]/b[height<=720]/best",
    );
    expect(args[args.indexOf("--merge-output-format") + 1]).toBe("mkv");
    expect(args).not.toContain("--write-subs");
    expect(args).toContain("--no-write-subs");
    expect(args).toContain("--compat-options");
    expect(args[args.indexOf("--compat-options") + 1]).toBe("no-keep-subs");
    expect(args).toContain("--write-auto-subs");
    expect(args).not.toContain("--no-write-auto-subs");
    expect(args).toContain("--embed-subs");
    expect(args).not.toContain("--no-embed-subs");
    expect(args[args.indexOf("--sub-langs") + 1]).toBe("en,es");
    expect(args[args.indexOf("--convert-subs") + 1]).toBe("srt");
    expect(args[args.indexOf("--download-sections") + 1]).toBe("*01:10-02:30");
    expect(args).toContain("--force-keyframes-at-cuts");
    expect(args).not.toContain("--no-force-keyframes-at-cuts");
    expect(args[args.indexOf("--output") + 1]).toBe(
      "%(playlist_index&{} - |)s%(title)s [01-10 to 02-30].%(ext)s",
    );

    // Embed + Save emits both --write-subs and --embed-subs without no-keep-subs.
    const embedSaveSubs = applyDownloadOverrides(basePrefs, {
      type: "video",
      subtitleMode: "embed_save",
      subLangs: "en",
    });
    const embedSaveArgs = buildDownloadArgs(url, embedSaveSubs.prefs, ffmpegPath);
    expect(embedSaveArgs).toContain("--write-subs");
    expect(embedSaveArgs).toContain("--embed-subs");
    expect(embedSaveArgs).not.toContain("no-keep-subs");

    // Sidecar save mode emits --write-subs without --embed-subs.
    const saveSubs = applyDownloadOverrides(basePrefs, {
      type: "video",
      subtitleMode: "save",
      writeSubs: false,
      writeAutoSubs: true,
      subLangs: "ja",
      convertSubs: "vtt",
    });
    const saveArgs = buildDownloadArgs(url, saveSubs.prefs, ffmpegPath);
    expect(saveArgs).not.toContain("--embed-subs");
    expect(saveArgs).not.toContain("--write-subs");
    expect(saveArgs).toContain("--write-auto-subs");
    expect(saveArgs[saveArgs.indexOf("--sub-langs") + 1]).toBe("ja");
    expect(saveArgs[saveArgs.indexOf("--convert-subs") + 1]).toBe("vtt");

    // Subtitle off mode drops embed and write flags.
    const noSubs = applyDownloadOverrides(basePrefs, {
      type: "video",
      subtitleMode: "off",
    });
    const noSubArgs = buildDownloadArgs(url, noSubs.prefs, ffmpegPath);
    expect(noSubArgs).not.toContain("--embed-subs");
    expect(noSubArgs).not.toContain("--write-subs");

    // Audio mode with language preference rewrites bestaudio/best with safe fallbacks.
    const audioLang = applyDownloadOverrides(basePrefs, {
      type: "audio",
      audioLang: "hi",
    });
    const audioArgs = buildDownloadArgs(url, audioLang.prefs, ffmpegPath);
    expect(audioArgs[audioArgs.indexOf("--format") + 1]).toBe(
      "ba[language=hi]/ba[language^=hi-]/bestaudio/best",
    );

    // Rejects invalid clip range, audio language, and subtitle languages.
    expect(
      applyDownloadOverrides(basePrefs, { clipStart: "02:00", clipEnd: "01:00" }).error,
    ).toBeTruthy();
    expect(applyDownloadOverrides(basePrefs, { audioLang: "en]bad" }).error).toBeTruthy();
    expect(applyDownloadOverrides(basePrefs, { subLangs: ";;;" }).error).toBeTruthy();

    // Explicit copy outputTemplate overrides clipLabel template safely.
    const copyArgs = buildDownloadArgs(url, overridden.prefs, ffmpegPath, {
      clipLabel: overridden.clipLabel,
      outputTemplate: "Custom Copy.%(ext)s",
    });
    expect(copyArgs[copyArgs.indexOf("--output") + 1]).toBe("Custom Copy.%(ext)s");
  });
});
