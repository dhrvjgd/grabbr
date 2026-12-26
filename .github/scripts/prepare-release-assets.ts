import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";

export interface UpdateFileEntry {
  url: string;
  sha512: string;
  size?: number;
  blockMapSize?: number;
}

export interface UpdateManifest {
  version: string;
  files: UpdateFileEntry[];
  path?: string;
  sha512?: string;
  releaseDate?: string;
}

export interface PrepareReleaseAssetsOptions {
  readonly expectedManifests?: ReadonlyArray<string>;
  readonly expectedMacZipArches?: ReadonlyArray<string>;
  readonly expectedLinuxDebArches?: ReadonlyArray<string>;
  readonly expectedVersion?: string;
  readonly requireBlockmaps?: boolean;
}

const DEFAULT_EXPECTED_MANIFESTS = [
  "latest.yml",
  "latest-mac.yml",
  "latest-linux.yml",
  "latest-linux-arm64.yml",
] as const;

const DEFAULT_EXPECTED_MAC_ZIP_ARCHES = ["arm64", "x64"] as const;
const DEFAULT_EXPECTED_LINUX_DEB_ARCHES = ["amd64", "arm64"] as const;
const HASH_CHUNK_BYTES = 1024 * 1024;
const BLOCKMAP_EXTENSIONS = [".exe", ".dmg", ".zip"] as const;
const CHECKSUMS_FILENAME = "SHA256SUMS.txt";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const hashFile = (
  filePath: string,
  algorithm: "sha256" | "sha512",
  encoding: "hex" | "base64",
): string => {
  const hash = createHash(algorithm);
  const buffer = Buffer.allocUnsafe(HASH_CHUNK_BYTES);
  const fd = openSync(filePath, "r");
  try {
    while (true) {
      const bytesRead = readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest(encoding);
};

const parseManifest = (raw: string, label: string): UpdateManifest => {
  const parsed = Bun.YAML.parse(raw);
  if (!isRecord(parsed)) {
    throw new Error(`Invalid update manifest ${label}: expected YAML mapping`);
  }

  if (typeof parsed.version !== "string" || parsed.version.length === 0) {
    throw new Error(`Invalid update manifest ${label}: missing string version`);
  }

  if (!Array.isArray(parsed.files) || parsed.files.length === 0) {
    throw new Error(`Invalid update manifest ${label}: missing non-empty files list`);
  }

  const files: UpdateFileEntry[] = parsed.files.map((item, idx) => {
    if (!isRecord(item)) {
      throw new Error(`Invalid update manifest ${label}: files[${idx}] is not a mapping`);
    }
    if (typeof item.url !== "string" || item.url.length === 0) {
      throw new Error(`Invalid update manifest ${label}: files[${idx}].url is missing`);
    }
    if (basename(item.url) !== item.url || item.url === "." || item.url === "..") {
      throw new Error(`Invalid update manifest ${label}: unsafe filename ${item.url}`);
    }
    if (typeof item.sha512 !== "string" || item.sha512.length === 0) {
      throw new Error(`Invalid update manifest ${label}: files[${idx}].sha512 is missing`);
    }

    const entry: UpdateFileEntry = {
      url: item.url,
      sha512: item.sha512,
    };
    if (typeof item.size === "number") {
      entry.size = item.size;
    }
    if (typeof item.blockMapSize === "number") {
      entry.blockMapSize = item.blockMapSize;
    }
    return entry;
  });

  const manifest: UpdateManifest = {
    version: parsed.version,
    files,
  };
  if (typeof parsed.path === "string" && parsed.path.length > 0) {
    if (basename(parsed.path) !== parsed.path || parsed.path === "." || parsed.path === "..") {
      throw new Error(`Invalid update manifest ${label}: unsafe path ${parsed.path}`);
    }
    manifest.path = parsed.path;
  }
  if (typeof parsed.sha512 === "string" && parsed.sha512.length > 0) {
    manifest.sha512 = parsed.sha512;
  }
  if (typeof parsed.releaseDate === "string" && parsed.releaseDate.length > 0) {
    manifest.releaseDate = parsed.releaseDate;
  }
  return manifest;
};

const compareMacEntries = (a: UpdateFileEntry, b: UpdateFileEntry): number => {
  const aZip = a.url.toLowerCase().endsWith(".zip") ? 0 : 1;
  const bZip = b.url.toLowerCase().endsWith(".zip") ? 0 : 1;
  if (aZip !== bZip) return aZip - bZip;

  const archRank = (url: string): number => {
    if (url.includes("arm64")) return 0;
    if (url.includes("x64")) return 1;
    return 2;
  };
  const rankDiff = archRank(a.url) - archRank(b.url);
  if (rankDiff !== 0) return rankDiff;

  return a.url.localeCompare(b.url);
};

export const mergeMacUpdateManifests = (
  manifests: ReadonlyArray<UpdateManifest>,
): UpdateManifest => {
  if (manifests.length === 0) {
    throw new Error("No latest-mac.yml manifests found to merge");
  }

  const version = manifests[0]!.version;
  const byUrl = new Map<string, UpdateFileEntry>();
  let latestReleaseDate: string | undefined;
  let latestReleaseTimestamp = Number.NEGATIVE_INFINITY;

  for (const manifest of manifests) {
    if (manifest.version !== version) {
      throw new Error(
        `Version mismatch while merging latest-mac.yml: expected ${version}, got ${manifest.version}`,
      );
    }

    if (manifest.releaseDate) {
      const parsedTs = Date.parse(manifest.releaseDate);
      if (Number.isNaN(parsedTs)) {
        throw new Error(`Invalid releaseDate in latest-mac.yml: ${manifest.releaseDate}`);
      }
      if (parsedTs > latestReleaseTimestamp) {
        latestReleaseTimestamp = parsedTs;
        latestReleaseDate = manifest.releaseDate;
      }
    }

    for (const file of manifest.files) {
      const existing = byUrl.get(file.url);
      if (existing) {
        if (existing.sha512 !== file.sha512 || existing.size !== file.size) {
          throw new Error(`Conflicting latest-mac.yml entries for ${file.url}`);
        }
        continue;
      }
      byUrl.set(file.url, { ...file });
    }
  }

  const files = Array.from(byUrl.values()).sort(compareMacEntries);
  const primaryZip = files.find((file) => file.url.toLowerCase().endsWith(".zip"));
  if (!primaryZip) {
    throw new Error("Merged latest-mac.yml does not contain any .zip update artifact");
  }

  const merged: UpdateManifest = {
    version,
    files,
    path: primaryZip.url,
    sha512: primaryZip.sha512,
  };
  if (latestReleaseDate) {
    merged.releaseDate = latestReleaseDate;
  }
  return merged;
};

const verifyManifestsInDir = (
  outputDir: string,
  expectedManifests: ReadonlyArray<string>,
  expectedMacZipArches: ReadonlyArray<string>,
  expectedLinuxDebArches: ReadonlyArray<string>,
  expectedVersion: string | undefined,
  requireBlockmaps: boolean,
): void => {
  const presentFiles = new Set(readdirSync(outputDir));

  for (const expected of expectedManifests) {
    if (!presentFiles.has(expected)) {
      throw new Error(`Missing required update manifest: ${expected}`);
    }
  }

  for (const arch of expectedLinuxDebArches) {
    const suffix = `-linux-${arch}.deb`;
    const hasDeb = [...presentFiles].some((name) => name.endsWith(suffix));
    if (!hasDeb) {
      throw new Error(`Missing required Linux .deb artifact for arch "${arch}"`);
    }
  }

  const manifestFiles = [...presentFiles]
    .filter((name) => name.startsWith("latest") && name.endsWith(".yml"))
    .sort();

  let seenVersion = expectedVersion;

  for (const manifestName of manifestFiles) {
    const raw = readFileSync(join(outputDir, manifestName), "utf8");
    const manifest = parseManifest(raw, manifestName);

    if (seenVersion === undefined) {
      seenVersion = manifest.version;
    } else if (manifest.version !== seenVersion) {
      throw new Error(
        `Version mismatch in ${manifestName}: expected ${seenVersion}, got ${manifest.version}`,
      );
    }

    const referenced = new Set<string>(manifest.files.map((entry) => entry.url));
    if (manifest.path) {
      referenced.add(manifest.path);
    }

    const sha512ByFile = new Map<string, string>();

    for (const filename of referenced) {
      const fullPath = join(outputDir, filename);
      if (!existsSync(fullPath)) {
        throw new Error(`Update manifest ${manifestName} references missing asset: ${filename}`);
      }
      sha512ByFile.set(filename, hashFile(fullPath, "sha512", "base64"));
    }

    for (const entry of manifest.files) {
      const fullPath = join(outputDir, entry.url);
      if (entry.size !== undefined) {
        const actualSize = statSync(fullPath).size;
        if (actualSize !== entry.size) {
          throw new Error(
            `Asset size mismatch for ${entry.url} in ${manifestName}: expected ${entry.size}, got ${actualSize}`,
          );
        }
      }

      const actualSha512 = sha512ByFile.get(entry.url);
      if (actualSha512 !== entry.sha512) {
        throw new Error(
          `SHA-512 mismatch for ${entry.url} in ${manifestName}: expected ${entry.sha512}, got ${actualSha512}`,
        );
      }

      if (
        requireBlockmaps &&
        BLOCKMAP_EXTENSIONS.some((ext) => entry.url.toLowerCase().endsWith(ext))
      ) {
        const blockmapName = `${entry.url}.blockmap`;
        if (!presentFiles.has(blockmapName)) {
          throw new Error(
            `Missing blockmap artifact ${blockmapName} referenced by ${manifestName}`,
          );
        }
      }
    }

    if (manifest.path && manifest.sha512) {
      const actualPathSha512 = sha512ByFile.get(manifest.path);
      if (actualPathSha512 !== manifest.sha512) {
        throw new Error(
          `SHA-512 mismatch for path ${manifest.path} in ${manifestName}: expected ${manifest.sha512}, got ${actualPathSha512}`,
        );
      }
    }

    if (manifestName === "latest-mac.yml") {
      const zipEntries = manifest.files.filter((entry) => entry.url.toLowerCase().endsWith(".zip"));
      for (const arch of expectedMacZipArches) {
        const hasArchZip = zipEntries.some((entry) => entry.url.includes(arch));
        if (!hasArchZip) {
          throw new Error(
            `latest-mac.yml is missing a .zip update artifact for macOS arch "${arch}"`,
          );
        }
      }
    }
  }
};

const writeChecksumsFile = (outputDir: string): void => {
  const files = readdirSync(outputDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== CHECKSUMS_FILENAME)
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const lines = files.map((name) => {
    const digest = hashFile(join(outputDir, name), "sha256", "hex");
    return `${digest}  ${name}`;
  });
  writeFileSync(join(outputDir, CHECKSUMS_FILENAME), `${lines.join("\n")}\n`, "utf8");
};

export const prepareReleaseAssets = (
  inputDir: string,
  outputDir: string,
  options: PrepareReleaseAssetsOptions = {},
): void => {
  const expectedManifests = options.expectedManifests ?? DEFAULT_EXPECTED_MANIFESTS;
  const expectedMacZipArches = options.expectedMacZipArches ?? DEFAULT_EXPECTED_MAC_ZIP_ARCHES;
  const expectedLinuxDebArches =
    options.expectedLinuxDebArches ?? DEFAULT_EXPECTED_LINUX_DEB_ARCHES;
  const requireBlockmaps = options.requireBlockmaps ?? true;

  const subdirs = readdirSync(inputDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  if (subdirs.length === 0) {
    throw new Error(`No artifact subdirectories found in ${inputDir}`);
  }

  rmSync(outputDir, { recursive: true, force: true });
  mkdirSync(outputDir, { recursive: true });

  const macManifests: UpdateManifest[] = [];
  const copiedFiles = new Set<string>();

  for (const subdir of subdirs) {
    const dirPath = join(inputDir, subdir);
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const sourcePath = join(dirPath, entry.name);

      if (entry.name === "latest-mac.yml") {
        macManifests.push(
          parseManifest(readFileSync(sourcePath, "utf8"), `${subdir}/${entry.name}`),
        );
        continue;
      }

      if (copiedFiles.has(entry.name)) {
        throw new Error(
          `Duplicate release artifact filename detected: ${entry.name} (from ${subdir})`,
        );
      }

      copyFileSync(sourcePath, join(outputDir, entry.name));
      copiedFiles.add(entry.name);
    }
  }

  if (macManifests.length > 0) {
    const mergedMac = mergeMacUpdateManifests(macManifests);
    writeFileSync(
      join(outputDir, "latest-mac.yml"),
      `${Bun.YAML.stringify(mergedMac, null, 2)}\n`,
      "utf8",
    );
  } else if (expectedManifests.includes("latest-mac.yml")) {
    throw new Error("No latest-mac.yml manifests found to merge");
  }

  verifyManifestsInDir(
    outputDir,
    expectedManifests,
    expectedMacZipArches,
    expectedLinuxDebArches,
    options.expectedVersion,
    requireBlockmaps,
  );
  writeChecksumsFile(outputDir);
};

const parseCliArgs = (
  args: ReadonlyArray<string>,
): { inputDir: string; outputDir: string; expectedVersion?: string } => {
  const positional: string[] = [];
  let expectedVersion: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--expected-version") {
      const value = args[i + 1];
      if (!value || value.length === 0) {
        throw new Error("--expected-version requires a non-empty version string");
      }
      expectedVersion = value;
      i += 1;
      continue;
    }
    positional.push(arg);
  }

  return {
    inputDir: positional[0] ?? "release-artifacts",
    outputDir: positional[1] ?? "release-dist",
    ...(expectedVersion ? { expectedVersion } : {}),
  };
};

if (import.meta.main) {
  const { inputDir, outputDir, expectedVersion } = parseCliArgs(process.argv.slice(2));
  prepareReleaseAssets(resolve(inputDir), resolve(outputDir), {
    ...(expectedVersion ? { expectedVersion } : {}),
  });
  console.log(`Prepared and verified release assets in ${resolve(outputDir)}`);
}
