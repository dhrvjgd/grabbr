import { mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

export const STAGING_ROOT_NAME = ".grabbr-tmp";

const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const resolveStagingRoot = (homeDir: string): string =>
  join(resolve(homeDir), STAGING_ROOT_NAME);

export const resolveStagingDir = (homeDir: string, jobId: string): string =>
  join(resolveStagingRoot(homeDir), jobId);

export const isPathInsideDir = (parentDir: string, targetPath: string): boolean => {
  const rel = relative(resolve(parentDir), resolve(targetPath));
  return rel.length > 0 && !rel.startsWith("..") && !isAbsolute(rel);
};

export const cleanupStagingDir = async (stagingDir: string): Promise<void> => {
  const resolvedStaging = resolve(stagingDir);
  await rm(resolvedStaging, { recursive: true, force: true }).catch(() => undefined);
  const parent = dirname(resolvedStaging);
  if (basename(parent) === STAGING_ROOT_NAME) {
    // Only succeeds when no other concurrent job still has a folder here.
    await rmdir(parent).catch(() => undefined);
  }
};

export const cleanupStaleStagingRoots = async (
  outputDirs: ReadonlyArray<string>,
  activeStagingDirs: ReadonlySet<string> = new Set(),
): Promise<void> => {
  const seenRoots = new Set<string>();
  for (const rawDir of outputDirs) {
    const trimmed = rawDir.trim();
    if (!trimmed) continue;
    const root = resolveStagingRoot(trimmed);
    if (seenRoots.has(root)) continue;
    seenRoots.add(root);

    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }

    await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && JOB_ID_RE.test(entry.name))
        .map((entry) => resolve(join(root, entry.name)))
        .filter((entryPath) => !activeStagingDirs.has(entryPath))
        .map((entryPath) => rm(entryPath, { recursive: true, force: true }).catch(() => undefined)),
    );

    await rmdir(root).catch(() => undefined);
  }
};

export const readStagingRegistry = async (registryPath: string): Promise<string[]> => {
  try {
    const parsed = JSON.parse(await readFile(registryPath, "utf8")) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is string => typeof item === "string" && item.trim().length > 0,
    );
  } catch {
    return [];
  }
};

export const writeStagingRegistry = async (
  registryPath: string,
  roots: ReadonlyArray<string>,
): Promise<void> => {
  const unique = [...new Set(roots.map((dir) => dir.trim()).filter(Boolean))];
  if (unique.length === 0) {
    await rm(registryPath, { force: true }).catch(() => undefined);
    return;
  }
  await mkdir(dirname(registryPath), { recursive: true });
  const tempPath = `${registryPath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, JSON.stringify(unique), "utf8");
  try {
    await rename(tempPath, registryPath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
};
