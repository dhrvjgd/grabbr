import type {
  MediaProbeEntry,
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
  readonly ext?: string;
  readonly height?: number | null;
  readonly vcodec?: string | null;
  readonly acodec?: string | null;
  readonly language?: string | null;
  readonly language_preference?: number | null;
  readonly format_note?: string | null;
}

export interface RawYtDlpProbeEntry {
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
): MediaProbeResult => {
  const isPlaylist = parsed._type === "playlist" || Array.isArray(parsed.entries);
  const isLive = parsed.is_live === true || parsed.live_status === "is_live";

  const entries: MediaProbeEntry[] | undefined = isPlaylist
    ? (parsed.entries ?? [])
        .filter((e): e is RawYtDlpProbeEntry => Boolean(e && (e.title || e.id)))
        .map((entry, idx) => ({
          index: idx + 1,
          id: typeof entry.id === "string" ? entry.id : undefined,
          title: typeof entry.title === "string" ? entry.title : `Item ${idx + 1}`,
          duration: typeof entry.duration === "number" ? entry.duration : undefined,
          url: typeof entry.url === "string" ? entry.url : undefined,
          thumbnail: entry.thumbnails?.[entry.thumbnails.length - 1]?.url ?? undefined,
        }))
    : undefined;

  let availableHeights: number[] | undefined;
  let audioLanguages: MediaProbeLanguageOption[] | undefined;

  if (!isPlaylist && Array.isArray(parsed.formats)) {
    const heightSet = new Set<number>();
    const audioLangMap = new Map<
      string,
      { code: string; label: string; isOriginal: boolean; priority: number }
    >();

    for (const fmt of parsed.formats) {
      if (!fmt || typeof fmt !== "object") continue;
      const isStoryboard =
        fmt.ext === "mhtml" ||
        (typeof fmt.format_note === "string" && /storyboard/i.test(fmt.format_note));
      if (
        !isStoryboard &&
        typeof fmt.height === "number" &&
        Number.isFinite(fmt.height) &&
        fmt.height > 0 &&
        typeof fmt.vcodec === "string" &&
        fmt.vcodec !== "none"
      ) {
        heightSet.add(Math.round(fmt.height));
      }

      if (
        typeof fmt.acodec === "string" &&
        fmt.acodec !== "none" &&
        typeof fmt.language === "string"
      ) {
        const lang = normalizeAudioLanguage(fmt.language);
        if (!lang || lang.toLowerCase() === "und" || lang.toLowerCase() === "none") continue;
        const isOriginal =
          (typeof fmt.language_preference === "number" && fmt.language_preference > 0) ||
          (typeof fmt.format_note === "string" && /\boriginal\b/i.test(fmt.format_note));
        const existing = audioLangMap.get(lang);
        if (!existing) {
          const baseLabel = formatLanguageLabel(lang);
          const label =
            isOriginal && !/\(original\)/i.test(baseLabel) ? `${baseLabel} (original)` : baseLabel;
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
          existing.label = /\(original\)/i.test(baseLabel) ? baseLabel : `${baseLabel} (original)`;
        }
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
    entryCount: typeof parsed.playlist_count === "number" ? parsed.playlist_count : entries?.length,
    entries,
    ...(availableHeights ? { availableHeights } : {}),
    ...(audioLanguages ? { audioLanguages } : {}),
    ...(subtitleLanguages ? { subtitleLanguages } : {}),
    ...(autoSubtitleLanguages ? { autoSubtitleLanguages } : {}),
  };
};
