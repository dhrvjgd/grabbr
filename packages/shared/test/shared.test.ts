import { describe, expect, test } from "bun:test";

import { Effect, Schema } from "effect";

import {
  compareNumericVersion,
  isFfmpegVersionSatisfied,
  isYtDlpVersionSatisfied,
  parseFfmpegVersion,
  parseYtDlpVersion,
} from "../src/binaries";
import { FFmpegEncoderEnum } from "../src/ffmpeg";
import {
  DefaultPreferences,
  getByPath,
  isPreferencePath,
  isReadOnlyPreferencePath,
  PreferencesSchema,
  withByPath,
} from "../src/preferences";
import {
  decodeMediaUrl,
  isPlaylistUrl,
  isValidUrl,
  normalizeMediaUrl,
  validateExternalHttpUrl,
} from "../src/url";
import {
  FormatSortAudioCodecEnum,
  FormatSortFieldEnum,
  FormatSortHdrEnum,
  hasJsRuntimeFlag,
  hasUnbalancedQuotes,
  normalizeFormatSortOrder,
  normalizeVideoFormatSelector,
  parseCustomYtDlpArgs,
  stripJsRuntimeFlags,
  VideoCodecEnum,
} from "../src/ytdlp";

describe("Media URL validation", () => {
  test("accepts valid YouTube and Instagram URLs", async () => {
    const validUrls = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://www.youtube.com/shorts/abc123",
      "https://www.youtube.com/live/live123",
      "https://www.youtube.com/embed/embed123",
      "https://www.youtube.com/clip/UgkxClip123",
      "https://www.youtube-nocookie.com/embed/embed123",
      "  https://www.instagram.com/reel/C12345/  ",
      "https://www.instagram.com/reels/C12345/",
      "https://www.instagram.com/some_user/reel/C12345/",
      "https://www.instagram.com/some_user/p/C12345/",
      "https://instagram.com/p/C12345",
      "https://m.instagram.com/tv/C12345",
      "https://instagr.am/p/C12345",
    ];

    for (const url of validUrls) {
      expect(isValidUrl(url)).toBe(true);
      const parsed = await Effect.runPromise(decodeMediaUrl(url));
      expect(parsed).toBe(url.trim());
    }
  });

  test("accepts playlist URLs and distinguishes them from single videos", () => {
    expect(isValidUrl("https://www.youtube.com/playlist?list=PL123abc")).toBe(true);
    expect(isValidUrl("https://www.youtube.com/watch?list=PL123abc")).toBe(true);
    expect(isValidUrl("https://www.youtube.com/playlist")).toBe(false);
    expect(isValidUrl("https://www.youtube.com/playlist?list=")).toBe(false);

    expect(isPlaylistUrl("https://www.youtube.com/playlist?list=PL123abc")).toBe(true);
    expect(isPlaylistUrl("https://www.youtube.com/watch?list=PL123abc")).toBe(true);
    expect(isPlaylistUrl("https://www.youtube.com/watch?v=abc&list=PL123abc")).toBe(false);
    expect(isPlaylistUrl("https://www.youtube.com/watch?v=abc")).toBe(false);
    expect(isPlaylistUrl("https://www.instagram.com/reel/C12345/")).toBe(false);
  });

  test("normalizes scheme-less supported URLs", async () => {
    expect(isValidUrl("youtube.com/watch?v=dQw4w9WgXcQ")).toBe(true);
    expect(normalizeMediaUrl("youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "https://youtube.com/watch?v=dQw4w9WgXcQ",
    );
    expect(isValidUrl("youtu.be/dQw4w9WgXcQ")).toBe(true);
    expect(normalizeMediaUrl("  instagram.com/reels/C12345/  ")).toBe(
      "https://instagram.com/reels/C12345/",
    );
  });

  test("rejects unsupported hosts, missing video ids, and non-http protocols", () => {
    const invalidUrls = [
      "",
      "   ",
      "not-a-url",
      "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch",
      "https://www.youtube.com/watch?v=",
      "https://youtu.be/",
      "https://www.youtube.com/shorts/",
      "https://www.youtube.com/channel/UC123",
      "https://www.youtube-nocookie.com/watch?v=dQw4w9WgXcQ",
      "https://www.instagram.com/username/",
      "https://www.instagram.com/reel/",
      "https://www.instagram.com/reels/",
      "https://www.instagram.com/stories/user/123/",
      "https://vimeo.com/123456",
    ];

    for (const url of invalidUrls) {
      expect(isValidUrl(url)).toBe(false);
    }
  });

  test("validateExternalHttpUrl allows only http and https protocols", () => {
    expect(validateExternalHttpUrl("  https://github.com/dhrvjgd/grabbr  ")).toBe(
      "https://github.com/dhrvjgd/grabbr",
    );
    expect(validateExternalHttpUrl("http://localhost:5173")).toBe("http://localhost:5173/");
    expect(() => validateExternalHttpUrl("file:///etc/passwd")).toThrow();
    expect(() => validateExternalHttpUrl("javascript:alert(1)")).toThrow();
    expect(() => validateExternalHttpUrl("ftp://example.com")).toThrow();
    expect(() => validateExternalHttpUrl("not a url")).toThrow();
  });
});

describe("Preferences schema and immutable path helpers", () => {
  test("validates DefaultPreferences and rejects out-of-range fields", () => {
    const decode = Schema.decodeUnknownSync(PreferencesSchema);
    expect(() => decode(DefaultPreferences)).not.toThrow();
    expect(DefaultPreferences.downloadHistoryLimit).toBe(100);
    expect(DefaultPreferences.base.filesystem.noPart).toBe(false);

    for (const validLimit of [0, 1000]) {
      const validHistoryLimit = {
        ...DefaultPreferences,
        downloadHistoryLimit: validLimit,
      };
      expect(() => decode(validHistoryLimit)).not.toThrow();
    }

    for (const invalidLimit of [-1, 1001, 1.5]) {
      const invalidHistoryLimit = {
        ...DefaultPreferences,
        downloadHistoryLimit: invalidLimit,
      };
      expect(() => decode(invalidHistoryLimit)).toThrow();
    }

    const invalidType = { ...DefaultPreferences, type: "podcast" };
    expect(() => decode(invalidType)).toThrow();

    const invalidCrf = withByPath(
      DefaultPreferences,
      "video.custom.postProcessing.postProcessorArgs.cpu.crf",
      99,
    );
    expect(() => decode(invalidCrf)).toThrow();
  });

  test("validates youtube playerClient preference paths and values", () => {
    expect(isPreferencePath("base.extractor.playerClient")).toBe(true);

    const decode = Schema.decodeUnknownSync(PreferencesSchema);
    const spoofed = withByPath(DefaultPreferences, "base.extractor.playerClient", "tv_simply");
    expect(() => decode(spoofed)).not.toThrow();
    expect(getByPath(spoofed, "base.extractor.playerClient")).toBe("tv_simply");

    const visionos = withByPath(DefaultPreferences, "base.extractor.playerClient", "visionos");
    expect(() => decode(visionos)).not.toThrow();

    const bogus = withByPath(DefaultPreferences, "base.extractor.playerClient", "smarttv");
    expect(() => decode(bogus)).toThrow();
  });

  test("withByPath works on proxied state (Svelte $state) instead of throwing", () => {
    // Svelte $state proxies cannot be passed to structuredClone.
    const proxied = new Proxy(structuredClone(DefaultPreferences), {});

    const updated = withByPath(proxied, "audio.preset", "custom");

    expect(getByPath(updated, "audio.preset")).toBe("custom");
    expect(getByPath(proxied, "audio.preset")).toBe("best");
    // Result must be plain data, not another proxy wrapping the source.
    expect(Reflect.getPrototypeOf(updated)).toBe(Object.prototype);
    expect(getByPath(updated, "supportedEncoders")).toEqual(["cpu"]);
  });

  test("withByPath returns updated clone without mutating original", () => {
    const updated = withByPath(DefaultPreferences, "supportedEncoders", [
      FFmpegEncoderEnum.CPU,
      FFmpegEncoderEnum.NVIDIA,
    ]);

    expect(getByPath(updated, "supportedEncoders")).toEqual([
      FFmpegEncoderEnum.CPU,
      FFmpegEncoderEnum.NVIDIA,
    ]);
    expect(DefaultPreferences.supportedEncoders).toEqual([FFmpegEncoderEnum.CPU]);
  });

  test("guards against prototype pollution and identifies read-only paths", () => {
    expect(isPreferencePath("__proto__.polluted")).toBe(false);
    expect(isPreferencePath("base.constructor.prototype")).toBe(false);
    expect(getByPath(DefaultPreferences, "constructor.name")).toBeUndefined();
    expect(() => withByPath(DefaultPreferences, "__proto__.polluted", true)).toThrow();
    expect(() => withByPath(DefaultPreferences, "base.prototype.x", true)).toThrow();

    expect(isReadOnlyPreferencePath("appVersion")).toBe(true);
    expect(isReadOnlyPreferencePath("supportedEncoders")).toBe(true);
    expect(isReadOnlyPreferencePath("encoderDetectionError")).toBe(true);
    expect(isReadOnlyPreferencePath("audio.preset")).toBe(false);
  });

  test("upgrades legacy height-capped video format selectors", () => {
    expect(normalizeVideoFormatSelector("bv[height<=1080]+ba/best")).toBe(
      "bv[height<=1080]+ba/b[height<=1080]/best",
    );
    expect(normalizeVideoFormatSelector("bv+ba/best")).toBe("bv+ba/best");
  });

  test("validates expanded formatSort preferences and priority order normalization", () => {
    const decode = Schema.decodeUnknownSync(PreferencesSchema);
    let prefs = withByPath(DefaultPreferences, "video.custom.videoFormat.formatSort", {
      enabled: true,
      vcodec: VideoCodecEnum.AV01,
      vcodecEnabled: true,
      acodec: FormatSortAudioCodecEnum.OPUS,
      hdr: FormatSortHdrEnum.HDR10,
      fps: 60,
      preferSmallest: true,
      order: [
        FormatSortFieldEnum.RES,
        FormatSortFieldEnum.VCODEC,
        FormatSortFieldEnum.HDR,
        FormatSortFieldEnum.ACODEC,
        FormatSortFieldEnum.FPS,
        FormatSortFieldEnum.SIZE,
      ],
    });
    expect(() => decode(prefs)).not.toThrow();

    prefs = withByPath(prefs, "video.custom.videoFormat.formatSort.acodec", null);
    prefs = withByPath(prefs, "video.custom.videoFormat.formatSort.hdr", null);
    prefs = withByPath(prefs, "video.custom.videoFormat.formatSort.fps", null);
    expect(() => decode(prefs)).not.toThrow();

    const invalidCodec = withByPath(
      DefaultPreferences,
      "video.custom.videoFormat.formatSort.acodec",
      "invalid-codec",
    );
    expect(() => decode(invalidCodec)).toThrow();

    expect(normalizeFormatSortOrder([FormatSortFieldEnum.RES, FormatSortFieldEnum.RES])).toEqual([
      FormatSortFieldEnum.RES,
      FormatSortFieldEnum.VCODEC,
      FormatSortFieldEnum.ACODEC,
      FormatSortFieldEnum.FPS,
      FormatSortFieldEnum.HDR,
      FormatSortFieldEnum.SIZE,
    ]);
  });

  test("parses custom yt-dlp arguments with quotes, escapes, and quote validation", () => {
    expect(parseCustomYtDlpArgs("")).toEqual([]);
    expect(parseCustomYtDlpArgs("   ")).toEqual([]);
    expect(
      parseCustomYtDlpArgs(
        '--concurrent-fragments 4 --sub-langs "en.*,ja" --sponsorblock-mark all',
      ),
    ).toEqual([
      "--concurrent-fragments",
      "4",
      "--sub-langs",
      "en.*,ja",
      "--sponsorblock-mark",
      "all",
    ]);
    expect(parseCustomYtDlpArgs(`--paths 'C:\\Media\\YouTube' -o "a \\"b\\" c"`)).toEqual([
      "--paths",
      "C:\\Media\\YouTube",
      "-o",
      'a "b" c',
    ]);
    expect(parseCustomYtDlpArgs('--limit-rate 5M\n--sub-langs "en.*,ja"\n  --embed-subs')).toEqual([
      "--limit-rate",
      "5M",
      "--sub-langs",
      "en.*,ja",
      "--embed-subs",
    ]);
    expect(hasUnbalancedQuotes('--limit-rate "5M')).toBe(true);
    expect(hasUnbalancedQuotes("--limit-rate '5M")).toBe(true);
    expect(hasUnbalancedQuotes('--sub-langs "en.*"')).toBe(false);
    expect(hasJsRuntimeFlag(["--js-runtimes", "deno"])).toBe(true);
    expect(hasJsRuntimeFlag(["--js-runtimes=bun"])).toBe(true);
    expect(hasJsRuntimeFlag(["--no-js-runtimes"])).toBe(true);
    expect(hasJsRuntimeFlag(["--limit-rate", "5M"])).toBe(false);
    expect(
      stripJsRuntimeFlags([
        "--limit-rate",
        "5M",
        "--js-runtimes",
        "deno",
        "--js-runtimes=bun",
        "--no-js-runtimes",
        "--js-runtimes",
        "--embed-subs",
        "--",
        "--no-js-runtimes",
      ]),
    ).toEqual(["--limit-rate", "5M", "--embed-subs", "--", "--no-js-runtimes"]);
  });
});

describe("Binary version parsing and minimum checks", () => {
  test("parses and compares yt-dlp versions", () => {
    expect(parseYtDlpVersion("2026.12.01\n")).toBe("2026.12.01");
    expect(parseYtDlpVersion("2026.12.01.230000")).toBe("2026.12.01.230000");
    expect(compareNumericVersion("2026.12.01", "2026.12.01.1")).toBe(-1);
    expect(compareNumericVersion("2026.12.02", "2026.12.01.230000")).toBe(1);
    expect(isYtDlpVersionSatisfied("2026.06.01", null)).toBe(true);
    expect(isYtDlpVersionSatisfied("2026.06.01", "2026.12.01")).toBe(false);
    expect(isYtDlpVersionSatisfied("2026.12.01", "2026.12.01")).toBe(true);
    expect(isYtDlpVersionSatisfied("unparseable", "2026.12.01")).toBe(true);
  });

  test("parses and checks release and git FFmpeg versions", () => {
    expect(parseFfmpegVersion("ffmpeg version 7.1.1-1ubuntu1 Copyright")).toEqual({
      label: "7.1.1",
      kind: "release",
      release: "7.1.1",
    });
    expect(parseFfmpegVersion("ffmpeg version N-123456-gabcdef0-20261215 Copyright")).toEqual({
      label: "N-123456-gabcdef0-20261215",
      kind: "git",
      gitDate: "20261215",
    });
    expect(
      isFfmpegVersionSatisfied("ffmpeg version 7.0.2", { release: "7.1", gitDate: null }),
    ).toBe(false);
    expect(
      isFfmpegVersionSatisfied("ffmpeg version 7.1.0", { release: "7.1", gitDate: null }),
    ).toBe(true);
    expect(
      isFfmpegVersionSatisfied("ffmpeg version N-123456-gabcdef0-20261201", {
        release: "7.1",
        gitDate: "20261215",
      }),
    ).toBe(false);
    expect(
      isFfmpegVersionSatisfied("ffmpeg version N-123456-gabcdef0-20261215", {
        release: "7.1",
        gitDate: "20261215",
      }),
    ).toBe(true);
    expect(
      isFfmpegVersionSatisfied("ffmpeg version N-123456-gabcdef0-20261201", {
        release: "7.1",
        gitDate: null,
      }),
    ).toBe(true);
  });
});
