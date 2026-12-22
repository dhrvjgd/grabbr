import { accessSync, constants, statSync } from "node:fs";
import { delimiter, join } from "node:path";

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

export const findExecutable = (name: string): string | null => {
  if (!name) return null;
  const pathEnv = process.env["PATH"] ?? "";
  if (!pathEnv) return null;

  const isWindows = process.platform === "win32";
  const pathExts = isWindows
    ? (process.env["PATHEXT"] ?? ".COM;.EXE;.BAT;.CMD")
        .split(";")
        .map((ext) => ext.trim())
        .filter(Boolean)
    : [""];

  const hasExt =
    isWindows && pathExts.some((ext) => name.toLowerCase().endsWith(ext.toLowerCase()));
  const candidates = isWindows && !hasExt ? pathExts.map((ext) => `${name}${ext}`) : [name];

  for (const dir of pathEnv.split(delimiter)) {
    const cleaned = dir.trim().replace(/^"(.*)"$/, "$1");
    if (!cleaned) continue;
    for (const filename of candidates) {
      const full = join(cleaned, filename);
      if (isExecutableFile(full)) {
        return full;
      }
    }
  }

  return null;
};
