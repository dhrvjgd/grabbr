import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { mkdir, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

export interface SavedToolchainConfig {
  readonly ffmpegPath: string;
  readonly ffprobePath: string;
}

export const ffmpegExeName = (base: "ffmpeg" | "ffprobe"): string =>
  process.platform === "win32" ? `${base}.exe` : base;

/**
 * Default app-agnostic FFmpeg binary directory shared with PostKit.
 * - Linux / macOS: `~/.local/bin`
 * - Windows: `%LOCALAPPDATA%\\ffmpeg\\bin`
 */
export const resolveDefaultFfmpegBinDir = (): string => {
  if (process.platform === "win32") {
    const localAppData = process.env["LOCALAPPDATA"] || join(homedir(), "AppData", "Local");
    return join(localAppData, "ffmpeg", "bin");
  }
  return join(homedir(), ".local", "bin");
};

export const normalizeNativePath = (filePath: string): string => {
  const trimmed = filePath.trim();
  if (process.platform === "win32" && /^[A-Za-z]:$/.test(trimmed)) {
    return `${trimmed}\\`;
  }
  return resolve(trimmed);
};

export const resolveInstallTargetDir = (selectedDir: string): string => {
  const normalized = normalizeNativePath(selectedDir);
  if (basename(normalized).toLowerCase() === "ffmpeg") {
    return normalized;
  }
  return join(normalized, "ffmpeg");
};

export const findExistingStartFolder = (preferred?: string): string => {
  let current = preferred?.trim() ? normalizeNativePath(preferred) : homedir();
  while (current && !existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) return homedir();
    current = parent;
  }
  return current || homedir();
};

export const getSavedToolchainConfigPath = (userDataDir: string): string =>
  join(userDataDir, "toolchain.json");

export const readSavedToolchainConfigSync = (userDataDir: string): SavedToolchainConfig | null => {
  const configPath = getSavedToolchainConfigPath(userDataDir);
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as Partial<SavedToolchainConfig>;
    const ffmpegPath = typeof parsed.ffmpegPath === "string" ? parsed.ffmpegPath.trim() : "";
    const ffprobePath = typeof parsed.ffprobePath === "string" ? parsed.ffprobePath.trim() : "";
    if (!ffmpegPath || !ffprobePath) return null;
    return { ffmpegPath, ffprobePath };
  } catch {
    return null;
  }
};

export const saveToolchainConfig = async (
  userDataDir: string,
  ffmpegPath: string,
  ffprobePath: string,
): Promise<void> => {
  await mkdir(userDataDir, { recursive: true });
  const payload: SavedToolchainConfig = { ffmpegPath, ffprobePath };
  await writeFile(
    getSavedToolchainConfigPath(userDataDir),
    JSON.stringify(payload, null, 2),
    "utf8",
  );
};

export const clearSavedToolchainConfig = async (userDataDir: string): Promise<void> => {
  await rm(getSavedToolchainConfigPath(userDataDir), { force: true }).catch(() => undefined);
};

export const isExecutableFileSync = (candidate: string): boolean => {
  if (!existsSync(candidate)) return false;
  if (process.platform === "win32") return true;
  try {
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/**
 * Resolves a user-selected `ffmpeg` executable or directory containing both `ffmpeg` and `ffprobe`.
 */
export const resolveFfmpegSelection = async (
  selectedPath: string,
): Promise<
  | { readonly ok: true; readonly ffmpegPath: string; readonly ffprobePath: string }
  | { readonly ok: false; readonly message: string }
> => {
  const trimmed = selectedPath.trim();
  if (!trimmed) {
    return { ok: false, message: "No FFmpeg path was selected." };
  }

  const ffmpegBin = ffmpegExeName("ffmpeg");
  const ffprobeBin = ffmpegExeName("ffprobe");

  const info = await stat(trimmed).catch(() => null);
  if (!info) {
    return { ok: false, message: `Path does not exist: ${trimmed}` };
  }

  let ffmpegPath: string;
  let ffprobePath: string;

  if (info.isDirectory()) {
    ffmpegPath = join(trimmed, ffmpegBin);
    ffprobePath = join(trimmed, ffprobeBin);
  } else if (info.isFile()) {
    ffmpegPath = trimmed;
    ffprobePath = join(dirname(trimmed), ffprobeBin);
  } else {
    return {
      ok: false,
      message: "Selected path must be the ffmpeg executable or a folder containing it.",
    };
  }

  const ffmpegStat = await stat(ffmpegPath).catch(() => null);
  if (!ffmpegStat?.isFile()) {
    return { ok: false, message: `Could not find ${ffmpegBin} in ${dirname(ffmpegPath)}.` };
  }

  const ffprobeStat = await stat(ffprobePath).catch(() => null);
  if (!ffprobeStat?.isFile()) {
    return {
      ok: false,
      message: `Found ${ffmpegBin}, but ${ffprobeBin} is missing in ${dirname(ffmpegPath)}.`,
    };
  }

  return { ok: true, ffmpegPath, ffprobePath };
};

/**
 * Deletes legacy per-app `ffmpeg` and `ffprobe` binaries from Grabbr's `userData/bin`
 * directory (without touching `yt-dlp`). Skips deleting any file that matches the active paths.
 */
export const cleanupLegacyFfmpegBinDir = async (
  legacyBinDir: string,
  activePaths?: {
    readonly ffmpegPath?: string;
    readonly ffprobePath?: string;
  },
): Promise<void> => {
  const resolvedActiveFfmpeg = activePaths?.ffmpegPath
    ? resolve(activePaths.ffmpegPath)
    : undefined;
  const resolvedActiveFfprobe = activePaths?.ffprobePath
    ? resolve(activePaths.ffprobePath)
    : undefined;

  const ffmpegBin = ffmpegExeName("ffmpeg");
  const ffprobeBin = ffmpegExeName("ffprobe");

  for (const file of [
    join(legacyBinDir, ffmpegBin),
    join(legacyBinDir, ffprobeBin),
    join(legacyBinDir, `ffmpeg.staging${process.platform === "win32" ? ".exe" : ""}`),
    join(legacyBinDir, `ffprobe.staging${process.platform === "win32" ? ".exe" : ""}`),
    join(legacyBinDir, `.${ffmpegBin}.staging`),
    join(legacyBinDir, `.${ffprobeBin}.staging`),
  ]) {
    const resolvedFile = resolve(file);
    if (resolvedFile === resolvedActiveFfmpeg || resolvedFile === resolvedActiveFfprobe) {
      continue;
    }
    await rm(file, { force: true }).catch(() => undefined);
  }

  await rmdir(legacyBinDir).catch(() => undefined);
};
