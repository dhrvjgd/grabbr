export interface MinFfmpegVersion {
  readonly release: string | null;
  readonly gitDate: string | null;
}

export interface MinBinaryVersions {
  readonly ytDlp: string | null;
  readonly ffmpeg: MinFfmpegVersion;
}

/**
 * Minimum required binary versions enforced on startup via SetupDialog.
 * Set a field to enforce that version on the next release, or leave `null`
 * to accept any working installation.
 */
export const MIN_BINARY_VERSIONS: MinBinaryVersions = {
  ytDlp: null,
  ffmpeg: {
    release: null,
    gitDate: null,
  },
};

export type ParsedFfmpegVersion =
  | { readonly label: string; readonly kind: "release"; readonly release: string }
  | { readonly label: string; readonly kind: "git"; readonly gitDate: string | null };

export const compareNumericVersion = (a: string, b: string): number => {
  const partsA = a.split(".").map((segment) => Number.parseInt(segment, 10));
  const partsB = b.split(".").map((segment) => Number.parseInt(segment, 10));
  const length = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < length; i++) {
    const numA = Number.isFinite(partsA[i]) ? partsA[i]! : 0;
    const numB = Number.isFinite(partsB[i]) ? partsB[i]! : 0;
    if (numA !== numB) return numA < numB ? -1 : 1;
  }
  return 0;
};

export const parseYtDlpVersion = (raw: string): string | null => {
  const trimmed = raw.trim().replace(/^v/i, "");
  const match = /^(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?|\d+(?:\.\d+)+)/.exec(trimmed);
  return match?.[1] ?? null;
};

export const isYtDlpVersionSatisfied = (
  rawVersion: string | null | undefined,
  minVersion: string | null,
): boolean => {
  if (!minVersion) return true;
  if (!rawVersion) return true;
  const parsed = parseYtDlpVersion(rawVersion);
  const parsedMin = parseYtDlpVersion(minVersion);
  if (!parsed || !parsedMin) return true;
  return compareNumericVersion(parsed, parsedMin) >= 0;
};

export const parseFfmpegVersion = (raw: string): ParsedFfmpegVersion | null => {
  const firstLine = raw.split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (!firstLine) return null;

  const tokenMatch = /^ffmpeg version\s+(\S+)/i.exec(firstLine);
  const token = tokenMatch?.[1] ?? firstLine.split(/\s+/)[0] ?? "";
  if (!token) return null;

  const gitMatch = /^(N-\d+-g[0-9a-f]+(?:-(\d{8}))?)/i.exec(token);
  if (gitMatch) {
    return {
      label: gitMatch[1]!,
      kind: "git",
      gitDate: gitMatch[2] ?? null,
    };
  }

  const releaseMatch = /^(?:\d+:)?n?(\d+\.\d+(?:\.\d+)?)/i.exec(token);
  if (releaseMatch) {
    return {
      label: releaseMatch[1]!,
      kind: "release",
      release: releaseMatch[1]!,
    };
  }

  return null;
};

export const formatMinFfmpegVersion = (min: MinFfmpegVersion): string | undefined => {
  if (min.release && min.gitDate) return `${min.release} (or build ${min.gitDate})`;
  if (min.release) return min.release;
  if (min.gitDate) return `build ${min.gitDate}`;
  return undefined;
};

export const isFfmpegVersionSatisfied = (
  rawVersion: string | null | undefined,
  min: MinFfmpegVersion,
): boolean => {
  if (!min.release && !min.gitDate) return true;
  if (!rawVersion) return true;
  const parsed = parseFfmpegVersion(rawVersion);
  if (!parsed) return true;

  if (parsed.kind === "release") {
    if (!min.release) return true;
    const minRelease = /^(?:\d+:)?n?(\d+\.\d+(?:\.\d+)?)/i.exec(min.release)?.[1];
    if (!minRelease) return true;
    return compareNumericVersion(parsed.release, minRelease) >= 0;
  }

  // Git build (e.g. yt-dlp/FFmpeg-Builds master-latest): compare YYYYMMDD when both are present.
  if (!min.gitDate || !parsed.gitDate) return true;
  const normalizedMinDate = min.gitDate.replace(/[^0-9]/g, "");
  if (!/^\d{8}$/.test(normalizedMinDate) || !/^\d{8}$/.test(parsed.gitDate)) return true;
  return parsed.gitDate >= normalizedMinDate;
};
