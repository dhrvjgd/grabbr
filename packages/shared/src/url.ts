import { Schema } from "effect";

const VALID_YOUTUBE_HOSTS = new Set([
  "youtu.be",
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
]);

const VALID_INSTAGRAM_HOSTS = new Set(["instagram.com", "www.instagram.com", "m.instagram.com"]);

export const isSupportedMediaUrl = (rawUrl: string): boolean => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return false;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }

    const { hostname, pathname, searchParams } = parsed;

    if (VALID_YOUTUBE_HOSTS.has(hostname)) {
      if (hostname === "youtu.be") {
        return pathname.length > 1;
      }
      if (pathname === "/watch") {
        const videoId = searchParams.get("v");
        return videoId !== null && videoId.length > 0;
      }
      if (
        pathname.startsWith("/embed/") ||
        pathname.startsWith("/shorts/") ||
        pathname.startsWith("/live/")
      ) {
        return (pathname.split("/")[2]?.length ?? 0) > 0;
      }
      return false;
    }

    if (VALID_INSTAGRAM_HOSTS.has(hostname)) {
      if (
        pathname.startsWith("/p/") ||
        pathname.startsWith("/reel/") ||
        pathname.startsWith("/tv/")
      ) {
        const segments = pathname.split("/");
        return segments.length >= 3 && (segments[2]?.length ?? 0) > 0;
      }
      return false;
    }

    return false;
  } catch {
    return false;
  }
};

export const MediaUrlSchema = Schema.Trim.check(
  Schema.makeFilter(
    (input) =>
      isSupportedMediaUrl(input) || "Expected a supported YouTube or Instagram video/post URL",
  ),
);

export type MediaUrl = typeof MediaUrlSchema.Type;

export const decodeMediaUrl = Schema.decodeUnknownEffect(MediaUrlSchema);
export const isValidUrl = (url: string): boolean => isSupportedMediaUrl(url);
