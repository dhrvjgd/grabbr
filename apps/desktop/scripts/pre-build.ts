import { chmod, copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Effect, Path, Schema } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { BunChildProcessSpawnerLayer } from "../src/services/BunChildProcessSpawner.ts";

type OS = "win32" | "darwin" | "linux";
type ARCH = "x64" | "arm64";

class PreBuildError extends Schema.TaggedError<PreBuildError>()("PreBuildError", {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

const BIN_DIR = "bin";

const getSystemInfo = Effect.try({
  try: (): { os: OS; arch: ARCH } => {
    const os = process.platform;
    if (os !== "win32" && os !== "darwin" && os !== "linux") {
      throw new Error(`Unsupported OS: ${os}`);
    }
    return { os, arch: process.arch as ARCH };
  },
  catch: (cause) =>
    new PreBuildError({
      message: `Unsupported system platform: ${process.platform}`,
      cause,
    }),
});

const downloadFile = Effect.fn("preBuild.downloadFile")(function* (url: string, dest: string) {
  yield* Effect.logInfo(`Downloading ${url}`);
  const bytes = yield* Effect.tryPromise({
    try: async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} downloading ${url}`);
      }
      return await response.bytes();
    },
    catch: (cause) => new PreBuildError({ message: `Failed to download ${url}`, cause }),
  });

  yield* Effect.tryPromise({
    try: () => Bun.write(dest, bytes),
    catch: (cause) => new PreBuildError({ message: `Failed to write ${dest}`, cause }),
  });
});

const findFile = async (dir: string, name: string): Promise<string | null> => {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = await findFile(full, name);
      if (hit) return hit;
    } else if (entry.name === name) {
      return full;
    }
  }
  return null;
};

const extractBinaries = Effect.fn("preBuild.extractBinaries")(function* (
  archive: string,
  names: ReadonlyArray<string>,
  isZip: boolean,
  os: OS,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const path = yield* Path.Path;
  const extractDir = path.join(tmpdir(), `grabbr-extract-${names[0] ?? "bin"}`);

  yield* Effect.acquireRelease(
    Effect.tryPromise({
      try: () => mkdir(extractDir, { recursive: true }),
      catch: (cause) => new PreBuildError({ message: `Failed to create ${extractDir}`, cause }),
    }),
    () =>
      Effect.promise(() =>
        Promise.all([
          rm(archive, { force: true }),
          rm(extractDir, { recursive: true, force: true }),
        ]),
      ),
  );

  const cmd = isZip
    ? ChildProcess.make("7z", ["x", archive, `-o${extractDir}`, "-y"])
    : ChildProcess.make("tar", ["-xf", archive, "-C", extractDir]);

  const exitCode = yield* spawner
    .exitCode(cmd)
    .pipe(
      Effect.mapError(
        (cause) => new PreBuildError({ message: `Extraction failed for ${archive}`, cause }),
      ),
    );
  if (exitCode !== ChildProcessSpawner.ExitCode(0)) {
    return yield* new PreBuildError({ message: `Extractor exited with code ${exitCode}` });
  }

  yield* Effect.forEach(
    names,
    Effect.fnUntraced(function* (name) {
      const src = yield* Effect.tryPromise({
        try: () => findFile(extractDir, name),
        catch: (cause) => new PreBuildError({ message: `Failed searching ${name}`, cause }),
      });
      if (!src) {
        return yield* new PreBuildError({ message: `${name} not found in archive` });
      }
      const dest = path.join(BIN_DIR, name);
      yield* Effect.tryPromise({
        try: async () => {
          await copyFile(src, dest);
          if (os !== "win32") {
            await chmod(dest, 0o755);
          }
        },
        catch: (cause) => new PreBuildError({ message: `Failed copying ${name}`, cause }),
      });
    }),
    { concurrency: "unbounded" },
  );
});

const downloadYtDlp = Effect.fn("preBuild.downloadYtDlp")(function* (os: OS, arch: ARCH) {
  const urls: Record<OS, Record<ARCH, string>> = {
    win32: {
      x64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
      arm64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
    },
    darwin: {
      x64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos",
      arm64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos",
    },
    linux: {
      x64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux",
      arm64: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux_aarch64",
    },
  };
  const filename = os === "win32" ? "yt-dlp.exe" : "yt-dlp";
  const dest = join(BIN_DIR, filename);

  yield* downloadFile(urls[os][arch], dest);
  if (os !== "win32") {
    yield* Effect.tryPromise({
      try: () => chmod(dest, 0o755),
      catch: (cause) => new PreBuildError({ message: `Failed chmod on ${dest}`, cause }),
    });
  }
});

const downloadFFmpeg = Effect.fn("preBuild.downloadFFmpeg")(function* (os: OS, arch: ARCH) {
  if (os === "win32") {
    const urls: Record<ARCH, string> = {
      x64: "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip",
      arm64:
        "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-winarm64-gpl.zip",
    };
    const tmp = join(tmpdir(), "ffmpeg.zip");
    yield* downloadFile(urls[arch], tmp);
    yield* extractBinaries(tmp, ["ffmpeg.exe", "ffprobe.exe"], true, os).pipe(Effect.scoped);
  } else if (os === "linux") {
    const urls: Record<ARCH, string> = {
      x64: "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz",
      arm64:
        "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linuxarm64-gpl.tar.xz",
    };
    const tmp = join(tmpdir(), "ffmpeg.tar.xz");
    yield* downloadFile(urls[arch], tmp);
    yield* extractBinaries(tmp, ["ffmpeg", "ffprobe"], false, os).pipe(Effect.scoped);
  } else {
    yield* Effect.forEach(
      [
        { name: "ffmpeg", url: "https://evermeet.cx/ffmpeg/getrelease/zip" },
        { name: "ffprobe", url: "https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip" },
      ],
      Effect.fnUntraced(function* ({ name, url }) {
        const tmp = join(tmpdir(), `${name}.zip`);
        yield* downloadFile(url, tmp);
        yield* extractBinaries(tmp, [name], true, os).pipe(Effect.scoped);
      }),
      { concurrency: "unbounded" },
    );
  }
});

export const downloadBinaries = Effect.gen(function* () {
  const { os, arch } = yield* getSystemInfo;

  yield* Effect.tryPromise({
    try: async () => {
      await rm(BIN_DIR, { recursive: true, force: true });
      await mkdir(BIN_DIR, { recursive: true });
    },
    catch: (cause) => new PreBuildError({ message: "Failed preparing bin directory", cause }),
  });

  yield* Effect.all([downloadYtDlp(os, arch), downloadFFmpeg(os, arch)], {
    concurrency: "unbounded",
  });

  yield* Effect.logInfo(`All binaries downloaded into ${BIN_DIR}`);
}).pipe(Effect.provide(BunChildProcessSpawnerLayer), Effect.provide(Path.layer));

if (Bun.env["GITHUB_ACTIONS"] === "true") {
  await Effect.runPromise(
    downloadBinaries.pipe(
      Effect.catch((error) => Effect.logError("Pre-build script error", error)),
    ),
  );
}
