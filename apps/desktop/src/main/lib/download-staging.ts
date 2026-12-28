import { constants } from "node:fs";
import {
  appendFile,
  copyFile,
  link,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const STAGING_ROOT_NAME = ".grabbr-tmp";

const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const resolveStagingRoot = (homeDir: string): string =>
  join(resolve(homeDir), STAGING_ROOT_NAME);

export const resolveStagingDir = (homeDir: string, jobId: string): string =>
  join(resolveStagingRoot(homeDir), jobId);

export const isPathInsideDir = (parentDir: string, targetPath: string): boolean => {
  const rel = relative(resolve(parentDir), resolve(targetPath));
  return rel.length > 0 && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

export const renameWithRetry = async (src: string, dest: string): Promise<void> => {
  const maxAttempts = process.platform === "win32" ? 5 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await rename(src, dest);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (attempt < maxAttempts && (code === "EBUSY" || code === "EPERM")) {
        await new Promise((r) => setTimeout(r, 150 * attempt));
        continue;
      }
      throw error;
    }
  }
};

// A concurrent job may finish after the initial destination check. Hard links
// publish the completed file atomically without overwriting an existing path.
export const publishExclusive = async (src: string, dest: string): Promise<void> => {
  try {
    await link(src, dest);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EXDEV" && code !== "EPERM" && code !== "ENOTSUP" && code !== "ENOSYS")
      throw error;
    // Some removable drives and network filesystems cannot create hard links.
    await copyFile(src, dest, constants.COPYFILE_EXCL);
  }
};

// Saved originals never replace a previous download or a previous backup.
export const publishOriginal = async (src: string, dest: string): Promise<void> => {
  const ext = extname(dest);
  const stem = basename(dest, ext);
  const dir = dirname(dest);
  await mkdir(dir, { recursive: true });
  for (let index = 1; ; index++) {
    const path = index === 1 ? dest : join(dir, `${stem} (${index})${ext}`);
    try {
      await publishExclusive(src, path);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
};

const readArchive = async (path: string) =>
  readFile(path, "utf8").catch((error) => {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  });

// yt-dlp records a success before Grabbr converts and publishes the file. Give
// it a private snapshot, then merge only this job's additions under the archive lock.
export const stageDownloadArchive = async (args: string[], stagingDir: string) => {
  const flag = args.indexOf("--download-archive");
  const raw = args[flag + 1];
  if (flag < 0 || !raw) return;
  const archive =
    raw.startsWith("~/") || raw.startsWith("~" + sep) ? join(homedir(), raw.slice(2)) : raw;
  const snapshot = join(stagingDir, "download-archive.txt");
  const original = await readArchive(archive);
  const initial = original && !original.endsWith("\n") ? original + "\n" : original;
  await mkdir(stagingDir, { recursive: true });
  await writeFile(snapshot, initial);
  args[flag + 1] = snapshot;
  return async () => {
    const updated = await readFile(snapshot, "utf8");
    const additions = updated.slice(initial.length).split(/\r?\n/).filter(Boolean);
    if (!additions.length) return;
    const current = await readArchive(archive);
    const existing = new Set(current.split(/\r?\n/));
    const fresh = [...new Set(additions)].filter((line) => !existing.has(line));
    if (!fresh.length) return;
    await mkdir(dirname(archive), { recursive: true });
    const prefix = current && !current.endsWith("\n") ? "\n" : "";
    await appendFile(archive, prefix + fresh.join("\n") + "\n");
  };
};

// Even with --no-overwrites, post-processors can retag or delete media
// already present in yt-dlp's home. Keep that home private to this job.
export const createOutputStaging = (
  stagingDir: string,
  home: string,
  canReplace: (dest: string) => boolean,
) => {
  const readyDir = join(stagingDir, "completed");
  const conflicts = new Set<string>();
  const inputs = new Set<string>();
  const destination = (src: string) =>
    isPathInsideDir(readyDir, src) ? join(home, relative(readyDir, src)) : src;
  const publish = async (src: string, primary = true): Promise<string> => {
    const dest = destination(src);
    if (dest === src) return src;
    await mkdir(dirname(dest), { recursive: true });
    if (primary && canReplace(dest)) {
      await renameWithRetry(src, dest);
    } else {
      try {
        await publishExclusive(src, dest);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        if (primary) conflicts.add(dest);
      }
      await rm(src, { force: true });
    }
    return dest;
  };
  // Sidecars and kept source files are never targets of a track's Replace action.
  const publishExtras = async (keepInputs: boolean) => {
    const entries = await readdir(readyDir, { recursive: true, withFileTypes: true }).catch(
      (error) => {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      },
    );
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const src = join(entry.parentPath, entry.name);
      if (inputs.has(src)) {
        if (keepInputs) {
          await publishOriginal(src, destination(src));
          await rm(src, { force: true });
        }
      } else {
        await publish(src, false);
      }
    }
  };
  return { readyDir, destination, publish, publishExtras, conflicts, inputs };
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
  activeDirsById: ReadonlyMap<string, string> = new Map(),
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
        // Jobs can start while readdir is waiting on a slow drive.
        .filter((entryPath) => activeDirsById.get(basename(entryPath)) !== entryPath)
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
