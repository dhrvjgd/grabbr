import type {
  MediaProbeEntry,
  MediaProbeFormatOption,
  MediaProbeLanguageOption,
  MediaProbeResult,
} from "@grabbr/contracts/rpc";
import { sourceForUrl } from "@grabbr/shared/url";
import {
  formatLanguageLabel,
  normalizeAudioLanguage,
  normalizeSubtitleLangs,
} from "@grabbr/shared/ytdlp";

export interface RawYtDlpProbeFormat {
  readonly format_id?: string;
  readonly has_drm?: boolean | null;
  readonly ext?: string;
  readonly height?: number | null;
  readonly width?: number | null;
  readonly fps?: number | null;
  readonly vcodec?: string | null;
  readonly acodec?: string | null;
  readonly tbr?: number | null;
  readonly abr?: number | null;
  readonly vbr?: number | null;
  readonly filesize?: number | null;
  readonly filesize_approx?: number | null;
  readonly language?: string | null;
  readonly language_preference?: number | null;
  readonly format_note?: string | null;
}

const shortCodecLabel = (codec?: string | null): string => {
  if (!codec || codec === "none") return "";
  const lower = codec.toLowerCase();
  if (lower.startsWith("av01")) return "AV1";
  if (lower.startsWith("vp09") || lower.startsWith("vp9")) return "VP9";
  if (lower.startsWith("vp08") || lower.startsWith("vp8")) return "VP8";
  if (lower.startsWith("avc1") || lower.startsWith("h264")) return "H.264";
  if (lower.startsWith("hev1") || lower.startsWith("hvc1") || lower.startsWith("h265")) {
    return "H.265";
  }
  if (lower.startsWith("mp4a")) return "AAC";
  if (lower.startsWith("opus")) return "Opus";
  if (lower.startsWith("vorbis")) return "Vorbis";
  if (lower.startsWith("flac")) return "FLAC";
  if (lower.startsWith("mp3")) return "MP3";
  return codec.split(".")[0]!.toUpperCase();
};

const formatSizeCompact = (bytes?: number | null): string => {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${Math.round(bytes / 1024)} KB`;
};

const buildFormatLabel = (fmt: {
  kind: "video" | "audio" | "muxed";
  ext: string;
  height?: number;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  tbr?: number;
  filesize?: number;
  language?: string;
}): string => {
  const parts: string[] = [];
  if (fmt.kind !== "audio" && fmt.height) {
    const fps = fmt.fps && fmt.fps > 30 ? Math.round(fmt.fps) : "";
    parts.push(`${fmt.height}p${fps}`);
  }
  if (fmt.vcodec) parts.push(shortCodecLabel(fmt.vcodec));
  if (fmt.acodec) parts.push(shortCodecLabel(fmt.acodec));
  if (fmt.kind === "audio" && fmt.language) parts.push(fmt.language);
  if (fmt.tbr && fmt.tbr > 0) {
    parts.push(
      fmt.tbr >= 1000 ? `${(fmt.tbr / 1000).toFixed(1)} Mbps` : `${Math.round(fmt.tbr)} kbps`,
    );
  }
  if (fmt.ext) parts.push(fmt.ext.toUpperCase());
  const size = formatSizeCompact(fmt.filesize);
  if (size) parts.push(size);
  return parts.filter(Boolean).join(" · ");
};

export interface RawYtDlpProbeEntry {
  readonly playlist_index?: number | null;
  readonly id?: string;
  readonly title?: string;
  readonly duration?: number | null;
  readonly url?: string;
  readonly thumbnails?: ReadonlyArray<{ readonly url?: string }>;
}

export interface RawYtDlpProbeJson {
  readonly _type?: string;
  readonly title?: string;
  readonly thumbnail?: string;
  readonly duration?: number | null;
  readonly is_live?: boolean | null;
  readonly live_status?: string | null;
  readonly playlist_count?: number | null;
  readonly entries?: ReadonlyArray<RawYtDlpProbeEntry | null | undefined>;
  readonly formats?: ReadonlyArray<RawYtDlpProbeFormat | null | undefined>;
  readonly subtitles?: Readonly<Record<string, unknown>> | null;
  readonly automatic_captions?: Readonly<Record<string, unknown>> | null;
}

const compareLanguages = (
  a: { readonly code: string; readonly label: string; readonly priority: number },
  b: { readonly code: string; readonly label: string; readonly priority: number },
): number => {
  if (a.priority !== b.priority) return b.priority - a.priority;
  const aEn = a.code.toLowerCase().startsWith("en");
  const bEn = b.code.toLowerCase().startsWith("en");
  if (aEn !== bEn) return aEn ? -1 : 1;
  return a.label.localeCompare(b.label) || a.code.localeCompare(b.code);
};

const extractSubtitleLanguages = (
  tracks: Readonly<Record<string, unknown>> | null | undefined,
): MediaProbeLanguageOption[] | undefined => {
  if (!tracks || typeof tracks !== "object") return undefined;
  const seen = new Map<string, { code: string; label: string; priority: number }>();
  for (const rawKey of Object.keys(tracks)) {
    const trimmed = rawKey.trim();
    if (!trimmed) continue;
    if (/^live_chat/i.test(trimmed)) continue;
    const safe = normalizeSubtitleLangs(trimmed);
    if (!safe || safe.includes(",")) continue;
    if (seen.has(safe)) continue;
    const isOrig = /-orig$/i.test(safe);
    seen.set(safe, {
      code: safe,
      label: formatLanguageLabel(safe),
      priority: isOrig ? 2 : 0,
    });
  }
  if (seen.size === 0) return undefined;
  return [...seen.values()].sort(compareLanguages).map(({ code, label }) => ({ code, label }));
};

export const parseMediaProbeResult = (
  normalizedUrl: string,
  parsed: RawYtDlpProbeJson,
  options?: { readonly playlistStart?: number; readonly playlistEnd?: number },
): MediaProbeResult => {
  const isPlaylist = parsed._type === "playlist" || Array.isArray(parsed.entries);
  const isLive = parsed.is_live === true || parsed.live_status === "is_live";
  const playlistStart =
    options?.playlistStart && options.playlistStart > 0 ? options.playlistStart : 1;

  // Unavailable rows still occupy positions in yt-dlp's --playlist-items selector.
  const rows = isPlaylist ? (parsed.entries ?? []) : [];
  const entries: MediaProbeEntry[] = [];
  let nextIndex = playlistStart;
  for (const entry of rows) {
    const explicitIndex = entry?.playlist_index;
    const index =
      typeof explicitIndex === "number" &&
      Number.isSafeInteger(explicitIndex) &&
      explicitIndex >= nextIndex
        ? explicitIndex
        : nextIndex;
    nextIndex = index + 1;
    if (!entry || !(entry.title || entry.id)) continue;
    entries.push({
      index,
      id: typeof entry.id === "string" ? entry.id : undefined,
      title: typeof entry.title === "string" ? entry.title : `Item ${index}`,
      duration: typeof entry.duration === "number" ? entry.duration : undefined,
      url: typeof entry.url === "string" ? entry.url : undefined,
      thumbnail: entry.thumbnails?.at(-1)?.url,
    });
  }
  const total = typeof parsed.playlist_count === "number" ? parsed.playlist_count : undefined;
  const hasMoreEntries =
    rows.length > 0 &&
    (total !== undefined
      ? nextIndex <= total
      : options?.playlistEnd !== undefined && nextIndex > options.playlistEnd);

  let availableHeights: number[] | undefined;
  let audioLanguages: MediaProbeLanguageOption[] | undefined;
  let formats: MediaProbeFormatOption[] | undefined;

  if (!isPlaylist && Array.isArray(parsed.formats)) {
    const heightSet = new Set<number>();
    const audioLangMap = new Map<
      string,
      { code: string; label: string; isOriginal: boolean; priority: number }
    >();
    const parsedFormats = new Map<string, MediaProbeFormatOption>();

    for (const fmt of parsed.formats) {
      if (!fmt || typeof fmt !== "object" || fmt.has_drm === true) continue;
      const isStoryboard =
        fmt.ext === "mhtml" ||
        (typeof fmt.format_note === "string" && /storyboard/i.test(fmt.format_note));
      if (isStoryboard) continue;

      const hasVideo = typeof fmt.vcodec === "string" && fmt.vcodec !== "none";
      const hasAudio = typeof fmt.acodec === "string" && fmt.acodec !== "none";

      if (
        typeof fmt.height === "number" &&
        Number.isFinite(fmt.height) &&
        fmt.height > 0 &&
        hasVideo
      ) {
        heightSet.add(Math.round(fmt.height));
      }

      if (hasAudio && typeof fmt.language === "string") {
        const lang = normalizeAudioLanguage(fmt.language);
        if (lang && lang.toLowerCase() !== "und" && lang.toLowerCase() !== "none") {
          const isOriginal =
            (typeof fmt.language_preference === "number" && fmt.language_preference > 0) ||
            (typeof fmt.format_note === "string" && /\boriginal\b/i.test(fmt.format_note));
          const existing = audioLangMap.get(lang);
          if (!existing) {
            const baseLabel = formatLanguageLabel(lang);
            const label =
              isOriginal && !/\(original\)/i.test(baseLabel)
                ? `${baseLabel} (original)`
                : baseLabel;
            audioLangMap.set(lang, {
              code: lang,
              label,
              isOriginal,
              priority: isOriginal ? 2 : 0,
            });
          } else if (isOriginal && !existing.isOriginal) {
            const baseLabel = formatLanguageLabel(lang);
            existing.isOriginal = true;
            existing.priority = 2;
            existing.label = /\(original\)/i.test(baseLabel)
              ? baseLabel
              : `${baseLabel} (original)`;
          }
        }
      }

      const formatId = typeof fmt.format_id === "string" ? fmt.format_id.trim() : "";
      // An individual ID must not add yt-dlp selector operators such as + or /.
      if (/^[a-zA-Z0-9._-]+$/.test(formatId) && (hasVideo || hasAudio)) {
        const kind: MediaProbeFormatOption["kind"] =
          hasVideo && hasAudio ? "muxed" : hasVideo ? "video" : "audio";
        const filesize =
          typeof fmt.filesize === "number" && fmt.filesize > 0
            ? fmt.filesize
            : typeof fmt.filesize_approx === "number" && fmt.filesize_approx > 0
              ? fmt.filesize_approx
              : undefined;
        const tbr =
          typeof fmt.tbr === "number" && fmt.tbr > 0
            ? fmt.tbr
            : kind === "audio" && typeof fmt.abr === "number" && fmt.abr > 0
              ? fmt.abr
              : kind === "video" && typeof fmt.vbr === "number" && fmt.vbr > 0
                ? fmt.vbr
                : undefined;
        const lang =
          typeof fmt.language === "string" ? normalizeAudioLanguage(fmt.language) : undefined;
        const item = {
          formatId,
          ext: typeof fmt.ext === "string" ? fmt.ext : "",
          kind,
          ...(typeof fmt.height === "number" && fmt.height > 0
            ? { height: Math.round(fmt.height) }
            : {}),
          ...(typeof fmt.width === "number" && fmt.width > 0
            ? { width: Math.round(fmt.width) }
            : {}),
          ...(typeof fmt.fps === "number" && fmt.fps > 0 ? { fps: fmt.fps } : {}),
          ...(hasVideo ? { vcodec: fmt.vcodec! } : {}),
          ...(hasAudio ? { acodec: fmt.acodec! } : {}),
          ...(tbr !== undefined ? { tbr } : {}),
          ...(filesize !== undefined ? { filesize } : {}),
          ...(lang ? { language: lang } : {}),
        };
        parsedFormats.set(formatId, {
          ...item,
          label: buildFormatLabel(item),
        });
      }
    }

    if (heightSet.size > 0) {
      availableHeights = [...heightSet].sort((a, b) => b - a);
    }
    if (audioLangMap.size > 0) {
      audioLanguages = [...audioLangMap.values()]
        .sort(compareLanguages)
        .map(({ code, label }) => ({ code, label }));
    }
    if (parsedFormats.size > 0) {
      const kindRank: Record<MediaProbeFormatOption["kind"], number> = {
        video: 0,
        muxed: 1,
        audio: 2,
      };
      formats = [...parsedFormats.values()].sort((a, b) => {
        if (a.kind !== b.kind) return kindRank[a.kind] - kindRank[b.kind];
        if (a.kind !== "audio") {
          const hd = (b.height ?? 0) - (a.height ?? 0);
          if (hd !== 0) return hd;
          const fd = (b.fps ?? 0) - (a.fps ?? 0);
          if (fd !== 0) return fd;
        }
        return (b.tbr ?? 0) - (a.tbr ?? 0);
      });
    }
  }

  const subtitleLanguages = !isPlaylist ? extractSubtitleLanguages(parsed.subtitles) : undefined;
  const autoSubtitleLanguages = !isPlaylist
    ? extractSubtitleLanguages(parsed.automatic_captions)
    : undefined;

  return {
    url: normalizedUrl,
    source: sourceForUrl(normalizedUrl),
    title: parsed.title || normalizedUrl,
    thumbnail: parsed.thumbnail,
    duration: typeof parsed.duration === "number" ? parsed.duration : undefined,
    isPlaylist,
    ...(isLive ? { isLive: true } : {}),
    entryCount: total ?? (isPlaylist && !hasMoreEntries ? nextIndex - 1 : undefined),
    ...(hasMoreEntries ? { hasMoreEntries: true, nextPlaylistStart: nextIndex } : {}),
    entries: isPlaylist ? entries : undefined,
    ...(availableHeights ? { availableHeights } : {}),
    ...(audioLanguages ? { audioLanguages } : {}),
    ...(subtitleLanguages ? { subtitleLanguages } : {}),
    ...(autoSubtitleLanguages ? { autoSubtitleLanguages } : {}),
    ...(formats ? { formats } : {}),
  };
};
