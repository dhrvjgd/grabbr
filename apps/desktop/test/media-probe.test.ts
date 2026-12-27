import { describe, expect, test } from "bun:test";

import { parseMediaProbeResult } from "../src/main/lib/media-probe.ts";

describe("parseMediaProbeResult", () => {
  test("keeps original positions across unavailable entries and paginates by source rows", () => {
    const result = parseMediaProbeResult(
      "https://example.org/list",
      { entries: [null, { title: "Second" }, {}, { title: "Fourth" }, null] },
      { playlistStart: 51, playlistEnd: 55 },
    );
    expect(result.entries?.map((entry) => entry.index)).toEqual([52, 54]);
    expect(result.entryCount).toBeUndefined();
    expect(result.hasMoreEntries).toBe(true);
    expect(result.nextPlaylistStart).toBe(56);
  });

  test("uses explicit playlist positions and does not advertise a partial page as the total", () => {
    const result = parseMediaProbeResult(
      "https://example.org/list",
      { entries: [{ id: "item", playlist_index: 54 }], playlist_count: 54 },
      { playlistStart: 51, playlistEnd: 100 },
    );
    expect(result.entries?.[0]?.index).toBe(54);
    expect(result.entryCount).toBe(54);
    expect(result.hasMoreEntries).toBeFalsy();
    expect(result.nextPlaylistStart).toBeUndefined();

    const last = parseMediaProbeResult(
      "https://example.org/list",
      { entries: [{ id: "item" }] },
      { playlistStart: 51, playlistEnd: 100 },
    );
    expect(last.entryCount).toBe(51);
    expect(last.hasMoreEntries).toBeFalsy();
  });

  test("a page of unavailable rows can advance but an empty page stops", () => {
    const options = { playlistStart: 3, playlistEnd: 4 };
    const page = parseMediaProbeResult(
      "https://example.org/list",
      { entries: [null, null], playlist_count: 9 },
      options,
    );
    expect(page.entries).toEqual([]);
    expect(page.nextPlaylistStart).toBe(5);
    const empty = parseMediaProbeResult(
      "https://example.org/list",
      { entries: [], playlist_count: 9 },
      options,
    );
    expect(empty.nextPlaylistStart).toBeUndefined();
    expect(empty.hasMoreEntries).toBeFalsy();
  });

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

  test("extracts sortable exact format entries and paginated playlist indices", () => {
    const video = parseMediaProbeResult("https://www.youtube.com/watch?v=fmt1", {
      title: "Formats Test",
      formats: [
        { format_id: "sb0", ext: "mhtml", format_note: "storyboard" },
        {
          format_id: "137",
          ext: "mp4",
          height: 1080,
          fps: 60,
          vcodec: "avc1",
          acodec: "none",
          tbr: 4200,
          filesize: 50_000_000,
        },
        { format_id: "251", ext: "webm", vcodec: "none", acodec: "opus", abr: 160, language: "en" },
      ],
    });
    expect(video.formats?.map((f) => f.formatId)).toEqual(["137", "251"]);
    expect(video.formats?.[0]?.kind).toBe("video");
    expect(video.formats?.[1]?.kind).toBe("audio");

    const page = parseMediaProbeResult(
      "https://www.youtube.com/playlist?list=PLbig",
      {
        _type: "playlist",
        title: "Big List",
        playlist_count: 120,
        entries: [
          { id: "v51", title: "Item 51" },
          { id: "v52", title: "Item 52" },
        ],
      },
      { playlistStart: 51, playlistEnd: 100 },
    );
    expect(page.entries?.map((e) => e.index)).toEqual([51, 52]);
    expect(page.hasMoreEntries).toBe(true);
  });

  test("only offers unique, usable stream IDs in the exact picker", () => {
    const media = parseMediaProbeResult("https://example.org/video", {
      formats: [
        { format_id: "18", vcodec: "avc1", acodec: "mp4a", height: 360 },
        { format_id: "18", vcodec: "avc1", acodec: "mp4a", height: 360 },
        { format_id: "137+251", vcodec: "avc1", acodec: "mp4a", height: 1080 },
        { format_id: "hls-12", vcodec: "avc1", acodec: "none", height: 720 },
        { format_id: "drm", vcodec: "avc1", height: 2160, has_drm: true },
      ],
    });
    expect(media.formats?.map((format) => format.formatId)).toEqual(["hls-12", "18"]);
    expect(media.availableHeights).toEqual([1080, 720, 360]);
  });
});
