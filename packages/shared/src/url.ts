import { Schema } from "effect";

const VALID_YOUTUBE_HOSTS = new Set([
  "youtu.be",
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const VALID_INSTAGRAM_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
  "instagr.am",
  "www.instagr.am",
]);

const INSTAGRAM_MEDIA_KINDS = new Set(["p", "reel", "reels", "tv"]);
const YOUTUBE_PATH_PREFIXES = new Set(["embed", "shorts", "live", "clip", "v"]);

const parseWithOptionalHttps = (rawUrl: string): { url: URL; inferredScheme: boolean } | null => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed);
  try {
    const url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    return { url, inferredScheme: !hasScheme };
  } catch {
    return null;
  }
};

export const normalizeMediaUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  const parsed = parseWithOptionalHttps(trimmed);
  if (!parsed) return trimmed;
  return parsed.inferredScheme ? parsed.url.toString() : trimmed;
};

export const isSupportedMediaUrl = (rawUrl: string): boolean => {
  const parsedResult = parseWithOptionalHttps(rawUrl);
  if (!parsedResult) return false;

  const { url: parsed } = parsedResult;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const { pathname, searchParams } = parsed;
  const segments = pathname.split("/").filter(Boolean);

  if (VALID_YOUTUBE_HOSTS.has(hostname)) {
    if (hostname === "youtu.be") {
      return segments.length >= 1;
    }
    if (hostname === "youtube-nocookie.com" || hostname === "www.youtube-nocookie.com") {
      return segments[0] === "embed" && (segments[1]?.length ?? 0) > 0;
    }
    if (pathname === "/watch") {
      const videoId = searchParams.get("v");
      const listId = searchParams.get("list");
      return (videoId !== null && videoId.length > 0) || (listId !== null && listId.length > 0);
    }
    if (pathname === "/playlist") {
      const listId = searchParams.get("list");
      return listId !== null && listId.length > 0;
    }
    if (segments.length >= 2 && YOUTUBE_PATH_PREFIXES.has(segments[0]!)) {
      return segments[1]!.length > 0;
    }
    return false;
  }

  if (VALID_INSTAGRAM_HOSTS.has(hostname)) {
    if (segments.length >= 2 && INSTAGRAM_MEDIA_KINDS.has(segments[0]!)) {
      return segments[1]!.length > 0;
    }
    if (
      segments.length >= 3 &&
      segments[0]!.length > 0 &&
      segments[0] !== "stories" &&
      INSTAGRAM_MEDIA_KINDS.has(segments[1]!)
    ) {
      return segments[2]!.length > 0;
    }
    return false;
  }

  return false;
};

export const validateExternalHttpUrl = (rawUrl: string): string => {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Disallowed external URL scheme: ${parsed.protocol}`);
  }
  return parsed.toString();
};

export const MediaUrlSchema = Schema.Trim.check(
  Schema.makeFilter(
    (input) =>
      isSupportedMediaUrl(input) ||
      "Expected a supported YouTube or Instagram video, playlist, or post URL",
  ),
);

export type MediaUrl = typeof MediaUrlSchema.Type;

export const decodeMediaUrl = Schema.decodeUnknownEffect(MediaUrlSchema);
export const isValidUrl = (url: string): boolean => isSupportedMediaUrl(url);

/**
 * A URL that targets a whole playlist rather than a single video:
 * `/playlist?list=…`, or `/watch?list=…` with no single `v=` video.
 * A `watch?v=…&list=…` link still means the single video.
 */
export const isPlaylistUrl = (rawUrl: string): boolean => {
  const parsed = parseWithOptionalHttps(rawUrl);
  if (!parsed) return false;
  const { url } = parsed;
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!VALID_YOUTUBE_HOSTS.has(hostname) || hostname === "youtu.be") return false;
  const listId = url.searchParams.get("list");
  if (listId === null || listId.length === 0) return false;
  if (url.pathname === "/playlist") return true;
  if (url.pathname === "/watch") {
    const videoId = url.searchParams.get("v");
    return videoId === null || videoId.length === 0;
  }
  return false;
};
