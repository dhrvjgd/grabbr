import { describe, expect, test } from "bun:test";

import { parseMediaProbeResult } from "../src/main/lib/media-probe.ts";

describe("parseMediaProbeResult", () => {
  test("extracts sorted heights, multi-audio languages, subtitles, auto-captions, and live state", () => {
    const result = parseMediaProbeResult("https://www.youtube.com/watch?v=abc123", {
      title: "Sample Video",
      thumbnail: "https://i.ytimg.com/vi/abc123/maxresdefault.jpg",
      duration: 245,
      is_live: true,
      formats: [
        { ext: "mhtml", height: 90, vcodec: "images", format_note: "storyboard" },
        { ext: "mp4", height: 1080, vcodec: "avc1", acodec: "none" },
        { ext: "webm", height: 2160, vcodec: "vp9", acodec: "none" },
        { ext: "mp4", height: 720, vcodec: "avc1", acodec: "mp4a" },
        { ext: "mp4", height: 1080, vcodec: "vp9", acodec: "none" },
        {
          ext: "m4a",
          vcodec: "none",
          acodec: "mp4a",
          language: "es-419",
          format_note: "Spanish (Latin America)",
        },
        {
          ext: "m4a",
          vcodec: "none",
          acodec: "mp4a",
          language: "pt-BR",
          language_preference: 10,
          format_note: "Portuguese (Brazil) original (default)",
        },
        {
          ext: "webm",
          vcodec: "none",
          acodec: "opus",
          language: "en-US",
          format_note: "English (US)",
        },
        { ext: "webm", vcodec: "none", acodec: "opus", language: "und" },
        { ext: "webm", vcodec: "none", acodec: "opus", language: "none" },
      ],
      subtitles: {
        live_chat: [{}],
        LIVE_CHAT_REPLAY: [{}],
        fr: [{}],
        en: [{}],
        "bad;code": [{}],
      },
      automatic_captions: {
        live_chat: [{}],
        de: [{}],
        "en-orig": [{}],
        en: [{}],
      },
    });

    expect(result.isPlaylist).toBe(false);
    expect(result.isLive).toBe(true);
    expect(result.availableHeights).toEqual([2160, 1080, 720]);
    expect(result.audioLanguages).toEqual([
      { code: "pt-BR", label: "Brazilian Portuguese (original)" },
      { code: "en-US", label: "American English" },
      { code: "es-419", label: "Latin American Spanish" },
    ]);
    expect(result.subtitleLanguages).toEqual([
      { code: "en", label: "English" },
      { code: "fr", label: "French" },
    ]);
    expect(result.autoSubtitleLanguages).toEqual([
      { code: "en-orig", label: "English (original)" },
      { code: "en", label: "English" },
      { code: "de", label: "German" },
    ]);
  });

  test("parses playlists without attaching single-video track metadata", () => {
    const result = parseMediaProbeResult("https://www.youtube.com/playlist?list=PL123", {
      _type: "playlist",
      title: "My Playlist",
      playlist_count: 2,
      entries: [
        { id: "v1", title: "First", duration: 60, thumbnails: [{ url: "https://t/1.jpg" }] },
        { id: "v2", title: "Second", duration: 90, url: "https://www.youtube.com/watch?v=v2" },
        null,
      ],
      formats: [{ height: 1080, vcodec: "avc1" }],
      subtitles: { en: [{}] },
    });

    expect(result.isPlaylist).toBe(true);
    expect(result.isLive).toBeUndefined();
    expect(result.entryCount).toBe(2);
    expect(result.entries).toEqual([
      {
        index: 1,
        id: "v1",
        title: "First",
        duration: 60,
        url: undefined,
        thumbnail: "https://t/1.jpg",
      },
      {
        index: 2,
        id: "v2",
        title: "Second",
        duration: 90,
        url: "https://www.youtube.com/watch?v=v2",
        thumbnail: undefined,
      },
    ]);
    expect(result.availableHeights).toBeUndefined();
    expect(result.audioLanguages).toBeUndefined();
    expect(result.subtitleLanguages).toBeUndefined();
    expect(result.autoSubtitleLanguages).toBeUndefined();
  });
});
