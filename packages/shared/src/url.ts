import { Schema } from "effect";

const VALID_YOUTUBE_HOSTS = new Set([
  "youtu.be",
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "studio.youtube.com",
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
const NON_MEDIA_ASSET_EXT_RE =
  /\.(?:jpe?g|png|webp|avif|svg|ico|bmp|tiff?|heic|heif|css|js|mjs|woff2?|ttf|otf|pdf)$/i;

const KNOWN_SITE_LABELS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com)$/i, "YouTube"],
  [/(?:^|\.)(?:instagram\.com|instagr\.am)$/i, "Instagram"],
  [/(?:^|\.)(?:x\.com|twitter\.com)$/i, "X"],
  [/(?:^|\.)tiktok\.com$/i, "TikTok"],
  [/(?:^|\.)(?:reddit\.com|redd\.it)$/i, "Reddit"],
  [/(?:^|\.)twitch\.tv$/i, "Twitch"],
  [/(?:^|\.)vimeo\.com$/i, "Vimeo"],
  [/(?:^|\.)soundcloud\.com$/i, "SoundCloud"],
  [/(?:^|\.)bandcamp\.com$/i, "Bandcamp"],
  [/(?:^|\.)(?:facebook\.com|fb\.watch)$/i, "Facebook"],
  [/(?:^|\.)(?:bilibili\.com|b23\.tv)$/i, "Bilibili"],
  [/(?:^|\.)(?:dailymotion\.com|dai\.ly)$/i, "Dailymotion"],
];

const parseWithOptionalHttps = (rawUrl: string): { url: URL; inferredScheme: boolean } | null => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0 || /\s/.test(trimmed)) return null;

  // Avoid misreading host:port URLs (e.g. youtube.com:443/watch?v=...) as a URL scheme.
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:(?!\d+(?:[/?#]|$))/.test(trimmed);
  try {
    const url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    return { url, inferredScheme: !hasScheme };
  } catch {
    return null;
  }
};

const isValidHostname = (hostname: string): boolean => {
  if (!hostname) return false;
  if (hostname === "localhost") return true;
  if (hostname.startsWith("[") && hostname.endsWith("]")) return true;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return true;
  return hostname.includes(".") && !hostname.startsWith(".") && !hostname.endsWith(".");
};

const trimTrailingSlash = (pathname: string): string =>
  pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;

export const normalizeMediaUrl = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  const parsed = parseWithOptionalHttps(trimmed);
  if (!parsed) return trimmed;
  return parsed.inferredScheme ? parsed.url.toString() : trimmed;
};

export const sourceForUrl = (rawUrl: string): string => {
  const parsed = parseWithOptionalHttps(rawUrl);
  if (!parsed) return "External";
  const hostname = parsed.url.hostname.toLowerCase().replace(/\.$/, "");
  for (const [pattern, label] of KNOWN_SITE_LABELS) {
    if (pattern.test(hostname)) return label;
  }
  const clean = hostname.replace(/^www\./, "");
  return clean || "External";
};

export const isSupportedMediaUrl = (rawUrl: string): boolean => {
  const parsedResult = parseWithOptionalHttps(rawUrl);
  if (!parsedResult) return false;

  const { url: parsed } = parsedResult;
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!isValidHostname(hostname)) return false;

  const pathname = trimTrailingSlash(parsed.pathname);
  const { searchParams } = parsed;
  const segments = pathname.split("/").filter(Boolean);

  if (VALID_YOUTUBE_HOSTS.has(hostname)) {
    if (hostname === "youtu.be") {
      return segments.length === 1 && segments[0]!.length > 0;
    }
    if (hostname === "youtube-nocookie.com" || hostname === "www.youtube-nocookie.com") {
      if (segments[0] === "embed" && segments[1] === "videoseries") {
        const listId = searchParams.get("list");
        return listId !== null && listId.length > 0;
      }
      return segments[0] === "embed" && (segments[1]?.length ?? 0) > 0;
    }
    if (hostname === "studio.youtube.com") {
      return segments[0] === "video" && (segments[1]?.length ?? 0) > 0;
    }
    if (hostname === "music.youtube.com" && segments[0] === "browse") {
      return (segments[1]?.length ?? 0) > 0;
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
    if (segments[0] === "embed" && segments[1] === "videoseries") {
      const listId = searchParams.get("list");
      return listId !== null && listId.length > 0;
    }
    if (segments.length >= 2 && YOUTUBE_PATH_PREFIXES.has(segments[0]!)) {
      return segments[1]!.length > 0;
    }
    if (segments.length >= 1 && segments[0]!.startsWith("@") && segments[0]!.length > 1) {
      return true;
    }
    if (segments[0] === "channel" && (segments[1]?.length ?? 0) > 0) {
      return true;
    }
    return false;
  }

  if (VALID_INSTAGRAM_HOSTS.has(hostname)) {
    if (segments[0] === "share") {
      return segments.length >= 2 && segments[1]!.length > 0;
    }
    if (segments[0] === "reels" && segments[1] === "audio") {
      return false;
    }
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

  if (NON_MEDIA_ASSET_EXT_RE.test(pathname)) {
    return false;
  }

  // Allow any other valid http(s) media URL supported by yt-dlp.
  return true;
};

export const validateExternalHttpUrl = (rawUrl: string): string => {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Disallowed external URL scheme: ${parsed.protocol}`);
  }
  return parsed.toString();
};

export const MediaUrlSchema = Schema.Trim.check(
  Schema.makeFilter((input) => isSupportedMediaUrl(input) || "Expected a valid http(s) media URL"),
);

export type MediaUrl = typeof MediaUrlSchema.Type;

export const decodeMediaUrl = Schema.decodeUnknownEffect(MediaUrlSchema);
export const isValidUrl = (url: string): boolean => isSupportedMediaUrl(url);

// URI lists can have comment lines. A single-line input displays a batch
// separated by spaces, so require every word on each line to be a valid URL.
export const parseMediaUrls = (input: string): string[] =>
  input.split(/[\r\n]+/).flatMap((raw) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return [];
    const parts = line.split(/\s+/);
    return parts.every(isValidUrl) ? parts.map(normalizeMediaUrl) : [];
  });

/**
 * A URL that targets a whole playlist rather than a single video:
 * `/playlist?list=…`, `/embed/videoseries?list=…`, or `/watch?list=…` with no `v=` video.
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
  const pathname = trimTrailingSlash(url.pathname);
  if (pathname === "/playlist") return true;
  if (pathname === "/embed/videoseries") return true;
  if (pathname === "/watch") {
    const videoId = url.searchParams.get("v");
    return videoId === null || videoId.length === 0;
  }
  return false;
};
