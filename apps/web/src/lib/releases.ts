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
export const RELEASES_URL = `${REPO_URL}/releases` as const;
export const LATEST_RELEASE_URL = `${RELEASES_URL}/latest` as const;

export const PLATFORM_BUILDS: readonly PlatformBuild[] = [
  {
    id: "macos-arm64",
    os: "macos",
    osLabel: "macOS",
    arch: "arm64",
    archLabel: "Apple Silicon",
    shortLabel: "Apple Silicon",
    filename: "Grabbr-mac-arm64.dmg",
    downloadUrl: LATEST_RELEASE_URL,
    size: "—",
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
    filename: "Grabbr-mac-x64.dmg",
    downloadUrl: LATEST_RELEASE_URL,
    size: "—",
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
    filename: "Grabbr-win-x64-setup.exe",
    downloadUrl: LATEST_RELEASE_URL,
    size: "—",
    formatLabel: ".exe",
    requirement: "Windows 10 or 11",
    installHint: "Open the .exe file and follow the setup prompts.",
  },
  {
    id: "linux-x64",
    os: "linux",
    osLabel: "Linux",
    arch: "x64",
    archLabel: "64-bit",
    shortLabel: "64-bit",
    filename: "Grabbr-linux-x86_64.AppImage",
    downloadUrl: LATEST_RELEASE_URL,
    size: "—",
    formatLabel: ".AppImage",
    requirement: "64-bit Linux",
    installHint:
      "Make the AppImage executable and run it, or install the .deb package from GitHub Releases.",
  },
  {
    id: "linux-arm64",
    os: "linux",
    osLabel: "Linux",
    arch: "arm64",
    archLabel: "ARM64",
    shortLabel: "ARM64",
    filename: "Grabbr-linux-arm64.AppImage",
    downloadUrl: LATEST_RELEASE_URL,
    size: "—",
    formatLabel: ".AppImage",
    requirement: "ARM64 Linux",
    installHint:
      "Make the AppImage executable and run it, or install the .deb package from GitHub Releases.",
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

// electron-builder inserts the version after the product name. Compare the
// remaining filename exactly so a different platform or helper cannot match.
export const buildsFromReleaseAssets = (
  assets: readonly ReleaseAsset[],
): readonly PlatformBuild[] => {
  const installers = new Map<string, ReleaseAsset>();
  for (const asset of assets) {
    if (typeof asset?.name !== "string" || !Number.isSafeInteger(asset.size) || asset.size <= 0) {
      continue;
    }
    if (typeof asset.browser_download_url !== "string") continue;
    try {
      const url = new URL(asset.browser_download_url);
      if (url.protocol !== "https:" || !url.pathname.endsWith(`/${asset.name}`)) continue;
    } catch {
      continue;
    }
    const name = asset.name.replace(/^Grabbr-\d+\.\d+\.\d+-/i, "Grabbr-");
    installers.set(name.toLowerCase(), asset);
  }
  return PLATFORM_BUILDS.map((build) => {
    const asset = installers.get(build.filename.toLowerCase());
    if (!asset) return build;
    return {
      ...build,
      filename: asset.name,
      downloadUrl: asset.browser_download_url,
      size: formatAssetSize(asset.size),
    };
  });
};

type FetchRelease = (url: string, init: RequestInit) => Promise<Response>;

const isReleaseInstaller = (asset: ReleaseAsset): boolean => {
  if (typeof asset?.browser_download_url !== "string") return false;
  try {
    const url = new URL(asset.browser_download_url);
    const prefix = `${RELEASES_URL}/download/`;
    if (!url.href.startsWith(prefix)) return false;
    const [tag, file, ...rest] = url.href.slice(prefix.length).split("/");
    return Boolean(tag) && file === asset.name && !rest.length;
  } catch {
    return false;
  }
};

const loadLatestBuilds = async (fetchFn: FetchRelease): Promise<readonly PlatformBuild[]> => {
  try {
    const response = await fetchFn("https://api.github.com/repos/dhrvjgd/grabbr/releases/latest", {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return PLATFORM_BUILDS;
    const data = (await response.json()) as { assets?: readonly ReleaseAsset[] } | null;
    if (!Array.isArray(data?.assets)) return PLATFORM_BUILDS;
    return buildsFromReleaseAssets(data.assets.filter(isReleaseInstaller));
  } catch {
    return PLATFORM_BUILDS;
  }
};

const RELEASE_TTL_MS = 5 * 60_000;
const cache = new WeakMap<
  FetchRelease,
  { expiresAt: number; request: Promise<readonly PlatformBuild[]> }
>();

export const fetchLatestBuilds = (
  fetchFn: FetchRelease = fetch,
): Promise<readonly PlatformBuild[]> => {
  const cached = cache.get(fetchFn);
  if (cached && Date.now() < cached.expiresAt) return cached.request;

  const request = loadLatestBuilds(fetchFn).then((builds) => {
    if (builds.every((build) => build.downloadUrl === LATEST_RELEASE_URL)) cache.delete(fetchFn);
    return builds;
  });
  cache.set(fetchFn, { expiresAt: Date.now() + RELEASE_TTL_MS, request });
  return request;
};
