import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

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
}

const DEFAULT_EXPECTED_MANIFESTS = [
  "latest.yml",
  "latest-mac.yml",
  "latest-linux.yml",
  "latest-linux-arm64.yml",
] as const;

const DEFAULT_EXPECTED_MAC_ZIP_ARCHES = ["arm64", "x64"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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

  for (const manifest of manifests) {
    if (manifest.version !== version) {
      throw new Error(
        `Version mismatch while merging latest-mac.yml: expected ${version}, got ${manifest.version}`,
      );
    }

    if (
      manifest.releaseDate &&
      (!latestReleaseDate || Date.parse(manifest.releaseDate) > Date.parse(latestReleaseDate))
    ) {
      latestReleaseDate = manifest.releaseDate;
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

  return {
    version,
    files,
    path: primaryZip.url,
    sha512: primaryZip.sha512,
    releaseDate: latestReleaseDate ?? new Date().toISOString(),
  };
};

const verifyManifestsInDir = (
  outputDir: string,
  expectedManifests: ReadonlyArray<string>,
  expectedMacZipArches: ReadonlyArray<string>,
): void => {
  const presentFiles = new Set(readdirSync(outputDir));

  for (const expected of expectedManifests) {
    if (!presentFiles.has(expected)) {
      throw new Error(`Missing required update manifest: ${expected}`);
    }
  }

  const manifestFiles = [...presentFiles].filter(
    (name) => name.startsWith("latest") && name.endsWith(".yml"),
  );

  for (const manifestName of manifestFiles) {
    const raw = readFileSync(join(outputDir, manifestName), "utf8");
    const manifest = parseManifest(raw, manifestName);

    const referenced = new Set<string>(manifest.files.map((entry) => entry.url));
    if (manifest.path) {
      referenced.add(manifest.path);
    }

    for (const filename of referenced) {
      const fullPath = join(outputDir, filename);
      if (!existsSync(fullPath)) {
        throw new Error(`Update manifest ${manifestName} references missing asset: ${filename}`);
      }
    }

    for (const entry of manifest.files) {
      if (entry.size !== undefined) {
        const actualSize = statSync(join(outputDir, entry.url)).size;
        if (actualSize !== entry.size) {
          throw new Error(
            `Asset size mismatch for ${entry.url} in ${manifestName}: expected ${entry.size}, got ${actualSize}`,
          );
        }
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

export const prepareReleaseAssets = (
  inputDir: string,
  outputDir: string,
  options: PrepareReleaseAssetsOptions = {},
): void => {
  const expectedManifests = options.expectedManifests ?? DEFAULT_EXPECTED_MANIFESTS;
  const expectedMacZipArches = options.expectedMacZipArches ?? DEFAULT_EXPECTED_MAC_ZIP_ARCHES;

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

  const mergedMac = mergeMacUpdateManifests(macManifests);
  writeFileSync(
    join(outputDir, "latest-mac.yml"),
    `${Bun.YAML.stringify(mergedMac, null, 2)}\n`,
    "utf8",
  );

  verifyManifestsInDir(outputDir, expectedManifests, expectedMacZipArches);
};

if (import.meta.main) {
  const [inputArg = "release-artifacts", outputArg = "release-dist"] = process.argv.slice(2);
  prepareReleaseAssets(resolve(inputArg), resolve(outputArg));
  console.log(`Prepared and verified release assets in ${resolve(outputArg)}`);
}
