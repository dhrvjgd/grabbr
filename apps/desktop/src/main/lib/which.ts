import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

const isExecutableFile = (candidate: string): boolean => {
  try {
    if (!statSync(candidate).isFile()) return false;
    if (process.platform === "win32") return true;
    accessSync(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

export const findExecutable = (name: string, accept?: (file: string) => boolean): string | null => {
  if (!name) return null;
  const pathEnv = process.env["PATH"] ?? "";
  if (!pathEnv) return null;

  const isWindows = process.platform === "win32";
  // Skip .BAT/.CMD shims on Windows because Node refuses to spawn them without shell: true (CVE-2024-27980).
  const pathExts = isWindows
    ? (process.env["PATHEXT"] ?? ".COM;.EXE")
        .split(";")
        .map((ext) => ext.trim())
        .filter((ext) => ext && !/^\.(bat|cmd)$/i.test(ext))
    : [""];

  const hasExt =
    isWindows && pathExts.some((ext) => name.toLowerCase().endsWith(ext.toLowerCase()));
  if (isWindows && /\.(bat|cmd)$/i.test(name)) return null;
  const candidates = isWindows && !hasExt ? pathExts.map((ext) => `${name}${ext}`) : [name];

  for (const dir of pathEnv.split(delimiter)) {
    const cleaned = dir.trim().replace(/^"(.*)"$/, "$1");
    // Skip empty and relative PATH entries to avoid executing binaries from CWD.
    if (!cleaned || !isAbsolute(cleaned)) continue;
    for (const filename of candidates) {
      const full = join(cleaned, filename);
      if (isExecutableFile(full) && (!accept || accept(full))) {
        return full;
      }
    }
  }

  return null;
};
