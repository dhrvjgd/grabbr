import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cleanupStaleStagingRoots, resolveStagingDir } from "../src/main/lib/download-staging.ts";
import {
  cleanupLegacyFfmpegBinDir,
  isExecutableFileSync,
  readSavedToolchainConfigSync,
  resolveFfmpegSelection,
  saveToolchainConfig,
} from "../src/main/lib/ffmpeg-toolchain.ts";
import { findExecutable } from "../src/main/lib/which.ts";
import {
  formatBytes,
  formatDuration,
  formatEta,
  formatSpeed,
} from "../src/renderer/src/lib/format.ts";

describe("main & renderer helpers", () => {
  const tempDirs: string[] = [];

  const makeTempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "grabbr-helpers-test-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("startup cleanup protects jobs started while the output folder is being listed", async () => {
    const home = makeTempDir();
    const id = crypto.randomUUID();
    const live = resolveStagingDir(home, id);
    const stale = resolveStagingDir(home, crypto.randomUUID());
    mkdirSync(live, { recursive: true });
    mkdirSync(stale, { recursive: true });
    const active = new Map<string, string>();
    const cleanup = cleanupStaleStagingRoots([home], active);
    active.set(id, live);
    await cleanup;
    expect(existsSync(live)).toBe(true);
    expect(existsSync(stale)).toBe(false);
  });

  test("findExecutable skips relative PATH entries and directories", () => {
    const originalPath = process.env["PATH"];
    const dir = makeTempDir();
    const relDir = "relative-bin";
    mkdirSync(dir, { recursive: true });
    const binName = process.platform === "win32" ? "grabbr-test-tool.exe" : "grabbr-test-tool";
    mkdirSync(join(dir, "grabbr-test-dir"));
    const realBin = join(dir, binName);
    writeFileSync(realBin, "#!/bin/sh\nexit 0\n");
    chmodSync(realBin, 0o755);

    try {
      process.env["PATH"] = `${relDir}${process.platform === "win32" ? ";" : ":"}${dir}`;
      expect(findExecutable("grabbr-test-dir")).toBeNull();
      const foundTool = findExecutable("grabbr-test-tool");
      if (process.platform === "win32") {
        // Windows PATHEXT entries are typically uppercase (.EXE), while NTFS paths are case-insensitive.
        expect(foundTool?.toLowerCase()).toBe(realBin.toLowerCase());
      } else {
        expect(foundTool).toBe(realBin);
      }
      if (process.platform === "win32") {
        expect(findExecutable("shim.cmd")).toBeNull();
        expect(findExecutable("shim.bat")).toBeNull();
      }
    } finally {
      process.env["PATH"] = originalPath;
    }
  });

  test("ffmpeg-toolchain checks files only, saves atomically, and cleans legacy files safely", async () => {
    const dir = makeTempDir();
    const subDir = join(dir, "folder");
    mkdirSync(subDir);
    expect(isExecutableFileSync(subDir)).toBe(false);

    const ffmpegName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
    const ffprobeName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
    const ffmpegPath = join(dir, ffmpegName);
    const ffprobePath = join(dir, ffprobeName);
    writeFileSync(ffmpegPath, "#!/bin/sh\nexit 0\n");
    writeFileSync(ffprobePath, "#!/bin/sh\nexit 0\n");
    chmodSync(ffmpegPath, 0o755);
    chmodSync(ffprobePath, 0o755);

    const selection = await resolveFfmpegSelection(dir);
    expect(selection.ok).toBe(true);

    const userDataDir = join(dir, "userData");
    await saveToolchainConfig(userDataDir, ffmpegPath, ffprobePath);
    expect(readSavedToolchainConfigSync(userDataDir)).toEqual({ ffmpegPath, ffprobePath });

    await cleanupLegacyFfmpegBinDir(dir, { ffmpegPath, ffprobePath });
    expect(existsSync(ffmpegPath)).toBe(true);
    expect(existsSync(ffprobePath)).toBe(true);
  });

  test("format helpers guard NaN, Infinity, and negative inputs", () => {
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
    expect(formatBytes(-50)).toBe("0 B");
    expect(formatBytes(1500)).toBe("1.5 KB");

    expect(formatSpeed(Number.NaN)).toBe("");
    expect(formatSpeed(-1)).toBe("");
    expect(formatSpeed(2_500_000)).toBe("2.5 MB/s");

    expect(formatEta(Number.NaN)).toBe("");
    expect(formatEta(-10)).toBe("");
    expect(formatEta(90)).toBe("1m 30s left");

    expect(formatDuration(Number.NaN)).toBe("");
    expect(formatDuration(0)).toBe("");
    expect(formatDuration(3661)).toBe("1:01:01");
  });
});
