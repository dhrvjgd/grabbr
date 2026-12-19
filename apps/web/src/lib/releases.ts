export type PlatformOS = "macos" | "windows" | "linux";
export type PlatformArch = "arm64" | "x64";

export interface PlatformBuild {
  readonly id: `${PlatformOS}-${PlatformArch}`;
  readonly os: PlatformOS;
  readonly osLabel: string;
  readonly arch: PlatformArch;
  readonly archLabel: string;
  readonly shortLabel: string;
  readonly filename: string;
  readonly downloadUrl: string;
  readonly size: string;
  readonly formatLabel: string;
  readonly requirement: string;
  readonly installHint: string;
}

export const REPO_URL = "https://github.com/dhrvjgd/grabbr" as const;
export const RELEASES_URL = "https://github.com/dhrvjgd/grabbr/releases" as const;
const LATEST_DOWNLOAD_BASE = "https://github.com/dhrvjgd/grabbr/releases/latest/download" as const;

export const PLATFORM_BUILDS: readonly PlatformBuild[] = [
  {
    id: "macos-arm64",
    os: "macos",
    osLabel: "macOS",
    arch: "arm64",
    archLabel: "Apple Silicon",
    shortLabel: "Apple Silicon",
    filename: "macos-arm64-Grabbr.dmg",
    downloadUrl: `${LATEST_DOWNLOAD_BASE}/macos-arm64-Grabbr.dmg`,
    size: "34.4 MB",
    formatLabel: ".dmg",
    requirement: "macOS 13 or newer",
    installHint: "Open the disk image and drag Grabbr into Applications.",
  },
  {
    id: "macos-x64",
    os: "macos",
    osLabel: "macOS",
    arch: "x64",
    archLabel: "Intel",
    shortLabel: "Intel",
    filename: "macos-x64-Grabbr.dmg",
    downloadUrl: `${LATEST_DOWNLOAD_BASE}/macos-x64-Grabbr.dmg`,
    size: "37.6 MB",
    formatLabel: ".dmg",
    requirement: "macOS 13 or newer",
    installHint: "Open the disk image and drag Grabbr into Applications.",
  },
  {
    id: "windows-x64",
    os: "windows",
    osLabel: "Windows",
    arch: "x64",
    archLabel: "64-bit",
    shortLabel: "64-bit",
    filename: "win-x64-Grabbr-Setup.zip",
    downloadUrl: `${LATEST_DOWNLOAD_BASE}/win-x64-Grabbr-Setup.zip`,
    size: "48.2 MB",
    formatLabel: ".zip",
    requirement: "Windows 10 or 11",
    installHint: "Unzip the download and run the Grabbr installer.",
  },
  {
    id: "linux-x64",
    os: "linux",
    osLabel: "Linux",
    arch: "x64",
    archLabel: "64-bit",
    shortLabel: "64-bit",
    filename: "linux-x64-Grabbr-Setup.tar.gz",
    downloadUrl: `${LATEST_DOWNLOAD_BASE}/linux-x64-Grabbr-Setup.tar.gz`,
    size: "52.2 MB",
    formatLabel: ".tar.gz",
    requirement: "64-bit Linux",
    installHint: "Extract the archive and run the installer.",
  },
  {
    id: "linux-arm64",
    os: "linux",
    osLabel: "Linux",
    arch: "arm64",
    archLabel: "ARM64",
    shortLabel: "ARM64",
    filename: "linux-arm64-Grabbr-Setup.tar.gz",
    downloadUrl: `${LATEST_DOWNLOAD_BASE}/linux-arm64-Grabbr-Setup.tar.gz`,
    size: "51.1 MB",
    formatLabel: ".tar.gz",
    requirement: "ARM64 Linux",
    installHint: "Extract the archive and run the installer.",
  },
] as const;

export const buildsForOS = (
  os: PlatformOS,
  builds: readonly PlatformBuild[] = PLATFORM_BUILDS,
): readonly PlatformBuild[] => builds.filter((build) => build.os === os);

export const findBuild = (
  os: PlatformOS,
  arch: PlatformArch,
  builds: readonly PlatformBuild[] = PLATFORM_BUILDS,
): PlatformBuild => {
  const exact = builds.find((build) => build.os === os && build.arch === arch);
  if (exact) return exact;
  return builds.find((build) => build.os === os) ?? builds[0] ?? PLATFORM_BUILDS[0]!;
};

export const preferAvailableBuild = (
  recommended: PlatformBuild | null,
  available: readonly PlatformBuild[],
): PlatformBuild | null =>
  recommended ? (available.find((build) => build.id === recommended.id) ?? recommended) : null;

export interface ReleaseAsset {
  readonly name: string;
  readonly size: number;
  readonly browser_download_url: string;
}

export const formatAssetSize = (bytes: number): string =>
  bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.round(bytes / 1e3)} KB`;

const ASSET_MATCHERS: ReadonlyArray<{
  readonly id: PlatformBuild["id"];
  readonly matches: (name: string) => boolean;
}> = [
  {
    id: "macos-arm64",
    matches: (n) => n.includes("macos") && (n.includes("arm64") || n.includes("aarch64")),
  },
  {
    id: "macos-x64",
    matches: (n) =>
      n.includes("macos") && (n.includes("x64") || n.includes("intel")) && !n.includes("arm64"),
  },
  {
    id: "windows-x64",
    matches: (n) => n.includes("win") && !n.includes("arm"),
  },
  {
    id: "linux-x64",
    matches: (n) =>
      n.includes("linux") &&
      (n.includes("x64") || n.includes("amd64")) &&
      !n.includes("arm64") &&
      !n.includes("aarch64"),
  },
  {
    id: "linux-arm64",
    matches: (n) => n.includes("linux") && (n.includes("arm64") || n.includes("aarch64")),
  },
];

/**
 * Replaces fallback filename/size/download URL with the real latest-release
 * assets when they can be matched by platform token. Unmatched builds keep
 * their fallback values so the page never renders empty.
 */
export const buildsFromReleaseAssets = (
  assets: ReadonlyArray<ReleaseAsset>,
): readonly PlatformBuild[] =>
  PLATFORM_BUILDS.map((build) => {
    const matcher = ASSET_MATCHERS.find((entry) => entry.id === build.id);
    const asset = matcher
      ? assets.find((candidate) => matcher.matches(candidate.name.toLowerCase()))
      : undefined;
    if (!asset) return build;
    return {
      ...build,
      filename: asset.name,
      downloadUrl: asset.browser_download_url,
      size: formatAssetSize(asset.size),
    };
  });

export const fetchLatestBuilds = async (
  fetchFn: typeof fetch = fetch,
): Promise<readonly PlatformBuild[]> => {
  try {
    const response = await fetchFn("https://api.github.com/repos/dhrvjgd/grabbr/releases/latest");
    if (!response.ok) return PLATFORM_BUILDS;
    const data = (await response.json()) as { assets?: ReadonlyArray<ReleaseAsset> };
    if (!data.assets?.length) return PLATFORM_BUILDS;
    return buildsFromReleaseAssets(data.assets);
  } catch {
    return PLATFORM_BUILDS;
  }
};
