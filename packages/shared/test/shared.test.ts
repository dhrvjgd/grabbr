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
  parseMediaUrls,
  sourceForUrl,
  validateExternalHttpUrl,
} from "../src/url";
import {
  applyAudioLanguageToFormat,
  buildDownloadSectionArg,
  compileFilenamePattern,
  formatLanguageLabel,
  FormatSortAudioCodecEnum,
  FormatSortFieldEnum,
  FormatSortHdrEnum,
  isValidPlaylistItemsRange,
  normalizeAudioLanguage,
  normalizeClipTimestamp,
  normalizeFormatSortOrder,
  normalizeSubtitleLangs,
  normalizeVideoFormatSelector,
  parseTimestampToSeconds,
  previewFilename,
  sanitizeCliArgsForDisplay,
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
      "https://www.instagram.com/share/reel_abc/",
      "https://www.youtube.com/watch/?v=dQw4w9WgXcQ",
      "https://www.youtube.com/@SomeCreator",
      "https://www.youtube.com/channel/UC123",
      "https://www.youtube-nocookie.com/embed/videoseries?list=PL123",
      "https://music.youtube.com/browse/MPREb_123",
      "https://studio.youtube.com/video/abc123/edit",
      "https://vimeo.com/123456",
      "https://x.com/user/status/123456",
      "https://www.tiktok.com/@user/video/123456",
      "https://www.twitch.tv/videos/123456",
      "https://soundcloud.com/artist/track",
      "http://localhost:3000/video.mp4",
      "youtube.com:443/watch?v=dQw4w9WgXcQ",
    ];

    for (const url of validUrls) {
      expect(isValidUrl(url)).toBe(true);
      const parsed = await Effect.runPromise(decodeMediaUrl(url));
      expect(parsed).toBe(url.trim());
    }
  });

  test("accepts playlist URLs and distinguishes them from single videos", () => {
    expect(isValidUrl("https://www.youtube.com/playlist?list=PL123abc")).toBe(true);
    expect(isValidUrl("https://www.youtube.com/playlist/?list=PL123abc")).toBe(true);
    expect(isValidUrl("https://www.youtube.com/watch?list=PL123abc")).toBe(true);
    expect(isValidUrl("https://www.youtube.com/playlist")).toBe(false);
    expect(isValidUrl("https://www.youtube.com/playlist?list=")).toBe(false);

    expect(isPlaylistUrl("https://www.youtube.com/playlist?list=PL123abc")).toBe(true);
    expect(isPlaylistUrl("https://www.youtube.com/playlist/?list=PL123abc")).toBe(true);
    expect(isPlaylistUrl("https://www.youtube.com/embed/videoseries?list=PL123abc")).toBe(true);
    expect(isPlaylistUrl("https://www.youtube.com/watch?list=PL123abc")).toBe(true);
    expect(isPlaylistUrl("https://www.youtube.com/watch?v=abc&list=PL123abc")).toBe(false);
    expect(isPlaylistUrl("https://www.youtube.com/watch?v=abc")).toBe(false);
    expect(isPlaylistUrl("https://www.instagram.com/reel/C12345/")).toBe(false);
  });

  test("sourceForUrl labels known platforms and falls back to hostname", () => {
    expect(sourceForUrl("https://youtu.be/abc")).toBe("YouTube");
    expect(sourceForUrl("https://www.instagram.com/reel/1/")).toBe("Instagram");
    expect(sourceForUrl("https://vimeo.com/123")).toBe("Vimeo");
    expect(sourceForUrl("https://twitter.com/a/status/1")).toBe("X");
    expect(sourceForUrl("https://www.tiktok.com/@a/video/1")).toBe("TikTok");
    expect(sourceForUrl("https://www.reddit.com/r/all/comments/1/")).toBe("Reddit");
    expect(sourceForUrl("https://cdn.example.org/video.mp4")).toBe("cdn.example.org");
  });

  test("preserves pasted batches and URI lists without extracting links from prose", () => {
    const urls = ["https://youtu.be/abc", "https://vimeo.com/123"];
    const pasted = "# comment\r\nyoutu.be/abc\r\n\nfile:///bad\n https://vimeo.com/123 \r\n";
    expect(parseMediaUrls(pasted)).toEqual(urls);
    expect(parseMediaUrls(urls.join(" "))).toEqual(urls);
    expect(parseMediaUrls("see https://vimeo.com/123 in this message")).toEqual([]);
    expect(parseMediaUrls("https://example.org/a b")).toEqual([]);
    expect(parseMediaUrls(" # no links ")).toEqual([]);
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
      "https://youtu.be/extra/segment",
      "https://www.youtube-nocookie.com/watch?v=dQw4w9WgXcQ",
      "https://www.instagram.com/username/",
      "https://www.instagram.com/reel/",
      "https://www.instagram.com/reels/",
      "https://www.instagram.com/reels/audio/123/",
      "https://www.instagram.com/stories/user/123/",
      "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      "https://example.com/thumb.webp",
      "https://example.com/image.png?size=large",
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

    for (const validLimit of [0, 100]) {
      const validHistoryLimit = {
        ...DefaultPreferences,
        downloadHistoryLimit: validLimit,
      };
      expect(() => decode(validHistoryLimit)).not.toThrow();
    }

    for (const invalidLimit of [-1, 101, 1000, 1.5]) {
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

    const updated = withByPath(proxied, "audio.custom.postProcessing.audioFormat", "flac");

    expect(getByPath(updated, "audio.custom.postProcessing.audioFormat")).toBe("flac");
    expect(getByPath(proxied, "audio.custom.postProcessing.audioFormat")).toBe("mp3");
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
    expect(isReadOnlyPreferencePath("audio.custom.postProcessing.audioFormat")).toBe(false);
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

  test("sanitizes credential flags for display and deletes keys via withByPath", () => {
    expect(
      sanitizeCliArgsForDisplay([
        "--password",
        "secret",
        "--proxy",
        "http://alice:pw@127.0.0.1:8080",
      ]),
    ).toEqual(["--password", "[redacted]", "--proxy", "http://[redacted]@127.0.0.1:8080"]);

    // withByPath deletes undefined properties and clones values.
    const removed = withByPath(
      withByPath(DefaultPreferences, "base.general.compatOptions", "no-keep-subs"),
      "base.general.compatOptions",
      undefined,
    );
    expect("compatOptions" in removed.base.general).toBe(false);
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
    expect(parseFfmpegVersion("ffmpeg version 7:7.1.1-1ubuntu1 Copyright")).toEqual({
      label: "7.1.1",
      kind: "release",
      release: "7.1.1",
    });
    expect(
      isFfmpegVersionSatisfied("ffmpeg version 7:7.1.1-1ubuntu1", {
        release: "7.1",
        gitDate: null,
      }),
    ).toBe(true);
    expect(
      isFfmpegVersionSatisfied("ffmpeg version N-123456-gabcdef0-20261201", {
        release: "7.1",
        gitDate: null,
      }),
    ).toBe(true);
    expect(
      isFfmpegVersionSatisfied("ffmpeg version N-123456-gabcdef0-20261201", {
        release: "7.1",
        gitDate: "invalid",
      }),
    ).toBe(true);
  });
});

describe("Audio language, subtitle language, and clip section helpers", () => {
  test("defaults playlistFolder to true", () => {
    expect(DefaultPreferences.base.filesystem.playlistFolder).toBe(true);
  });

  test("normalizes audio language tags while preserving case and rejecting injection", () => {
    expect(normalizeAudioLanguage(" en-US ")).toBe("en-US");
    expect(normalizeAudioLanguage("zh-Hans")).toBe("zh-Hans");
    expect(normalizeAudioLanguage("hi")).toBe("hi");
    expect(normalizeAudioLanguage("")).toBeUndefined();
    expect(normalizeAudioLanguage("en]ba")).toBeUndefined();
    expect(normalizeAudioLanguage("en/ja")).toBeUndefined();
  });

  test("applies audio language to known selectors with safe fallbacks", () => {
    expect(applyAudioLanguageToFormat("bestaudio/best", "en")).toBe(
      "ba[language=en]/ba[language^=en-]/bestaudio/best",
    );
    expect(applyAudioLanguageToFormat("bestaudio/best", "pt-BR")).toBe(
      "ba[language=pt-BR]/bestaudio/best",
    );
    expect(applyAudioLanguageToFormat("bv+ba/best", "ja")).toBe(
      "bv+(ba[language=ja]/ba[language^=ja-]/ba)/b[language=ja]/b[language^=ja-]/best",
    );
    expect(applyAudioLanguageToFormat("bv[height<=1080]+ba/best", "en-US")).toBe(
      "bv[height<=1080]+(ba[language=en-US]/ba)/b[height<=1080][language=en-US]/b[height<=1080]/best/wv+(ba[language=en-US]/ba)",
    );
    expect(applyAudioLanguageToFormat("bv[height<=144]+ba/b[height<=144]/best")).toBe(
      "bv[height<=144]+ba/b[height<=144]/best/wv+ba",
    );
    expect(applyAudioLanguageToFormat("custom_format", "en")).toBe("custom_format");
    expect(applyAudioLanguageToFormat("bv+ba/best", null)).toBe("bv+ba/best");
  });

  test("normalizes comma-separated subtitle languages", () => {
    expect(normalizeSubtitleLangs(" en, es , en.*, en ")).toBe("en,es,en.*");
    expect(normalizeSubtitleLangs("   ")).toBeUndefined();
    expect(normalizeSubtitleLangs(";;,!!")).toBeUndefined();
    expect(normalizeSubtitleLangs("en, bad;lang, ja")).toBe("en,ja");
  });

  test("parses and validates clip timestamps and sections", () => {
    expect(parseTimestampToSeconds("90")).toBe(90);
    expect(parseTimestampToSeconds("1:30")).toBe(90);
    expect(parseTimestampToSeconds("01:02:03.5")).toBe(3723.5);
    expect(parseTimestampToSeconds("1:99")).toBeUndefined();
    expect(normalizeClipTimestamp("90.5")).toBe("01:30.5");
    expect(normalizeClipTimestamp("3661")).toBe("01:01:01");

    expect(buildDownloadSectionArg("", "")).toEqual({});
    expect(buildDownloadSectionArg("10", "45")).toEqual({
      section: "*00:10-00:45",
      label: "00-10 to 00-45",
      startSeconds: 10,
      endSeconds: 45,
    });
    expect(buildDownloadSectionArg("1:05", "")).toEqual({
      section: "*01:05-inf",
      label: "01-05 to end",
      startSeconds: 65,
      endSeconds: undefined,
    });
    expect(buildDownloadSectionArg("", "2:00")).toEqual({
      section: "*00:00-02:00",
      label: "00-00 to 02-00",
      startSeconds: undefined,
      endSeconds: 120,
    });
    expect(buildDownloadSectionArg("2:00", "1:00").error).toBeTruthy();
    expect(buildDownloadSectionArg("", "0").error).toBeTruthy();
    expect(buildDownloadSectionArg("abc", "").error).toBeTruthy();
  });

  test("formats language labels gracefully", () => {
    expect(formatLanguageLabel("en")).toBe("English");
    expect(formatLanguageLabel("en-orig")).toBe("English (original)");
    expect(formatLanguageLabel("zz-custom")).toBe("zz-custom");
  });
});

describe("Playlist ranges and filename templates", () => {
  test("validates each range and rejects empty groups, zero indices and zero steps", () => {
    for (const raw of ["", "1-5, 8, 12-", "1:10:2, -1", "::-1", "3:", "-4:-1"]) {
      expect(isValidPlaylistItemsRange(raw)).toBe(true);
    }
    for (const raw of ["0", "-", "1,,3", "1:0", "::0", "1-2:0", "1 2", ",", "abc"]) {
      expect(isValidPlaylistItemsRange(raw)).toBe(false);
    }
  });

  test("conditional filename parts own their separators and cannot produce empty stems", () => {
    expect(compileFilenamePattern(["title", "playlist_index", "height"], "_")).toBe(
      "%(title)s%(playlist_index&_{}|)s%(height&_{}p|)s.%(ext)s",
    );
    expect(compileFilenamePattern(["height", "playlist_index", "title"], ".")).toBe(
      "%(height&{}p.|)s%(playlist_index&{}.|)s%(title)s.%(ext)s",
    );
    expect(compileFilenamePattern(["playlist_index"])).toContain("%(title)s");
    expect(
      previewFilename(["playlist_index", "title", "height"], " - ", {
        isPlaylist: true,
        restricted: true,
      }),
    ).toBe("01-My_Video-1080p.mp4");
    expect(compileFilenamePattern(["playlist_index", "title"], " - ")).toBe(
      "%(playlist_index&{} - |)s%(title)s.%(ext)s",
    );
    expect(previewFilename(["title", "height"], "_", { ext: "vorbis" })).toBe("My Video.ogg");
    expect(previewFilename(["title"], "_", { ext: "alac" })).toBe("My Video.m4a");
    expect(previewFilename(["playlist_index"], "_", { isPlaylist: true })).toBe("01_My Video.mp4");
  });

  test("redacts both proxy passwords and browser profiles in previews", () => {
    expect(
      sanitizeCliArgsForDisplay([
        "--geo-verification-proxy=http://user:pass@proxy",
        "--cookies-from-browser",
        "firefox:private",
      ]),
    ).toEqual([
      "--geo-verification-proxy=http://[redacted]@proxy",
      "--cookies-from-browser",
      "[redacted]",
    ]);
  });
});
