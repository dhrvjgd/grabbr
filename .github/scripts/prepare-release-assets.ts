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

const absolutePath = (path: string): string => Bun.fileURLToPath(Bun.pathToFileURL(path));

const directoryId = async (path: string): Promise<string> => {
  const stat = await Bun.file(path).stat();
  if (!stat.isDirectory()) throw new Error(`Expected a directory: ${path}`);
  return `${stat.dev}:${stat.ino}`;
};

// Compare filesystem identities so a symlink or alternate spelling cannot bypass cleanup checks.
const containsDirectory = async (rootId: string, path: string): Promise<boolean> => {
  let id = await directoryId(path);
  while (id !== rootId) {
    path += "/..";
    const parentId = await directoryId(path);
    if (parentId === id) return false;
    id = parentId;
  }
  return true;
};

const resetOutput = async (input: string, output: string): Promise<void> => {
  // Absolute paths keep leading dashes out of the shell's option parser.
  await Bun.$`mkdir -p ${output}`;
  const outputId = await directoryId(output);
  if (
    (await containsDirectory(outputId, input)) ||
    (await containsDirectory(outputId, ".")) ||
    (await containsDirectory(await directoryId(input), output)) ||
    outputId === (await directoryId(`${output}/..`))
  ) {
    throw new Error(`Unsafe release output directory: ${output}`);
  }
  // Bun.write creates missing parent directories on the first write.
  await Bun.$`rm -rf ${output}`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// The release job runs on Linux even when verifying Windows filenames.
const isAssetName = (name: string): boolean =>
  name !== "." && name !== ".." && !/[\\/:]/.test(name);

interface FileDigests {
  readonly size: number;
  readonly sha256: string;
  readonly sha512?: string;
}

// Stream each installer once for both the updater and SHA256SUMS.txt.
const hashFile = async (filePath: string, forUpdater: boolean): Promise<FileDigests> => {
  const sha256 = new Bun.CryptoHasher("sha256");
  const sha512 = forUpdater ? new Bun.CryptoHasher("sha512") : undefined;
  let size = 0;
  for await (const chunk of Bun.file(filePath).stream(HASH_CHUNK_BYTES)) {
    size += chunk.byteLength;
    sha256.update(chunk);
    sha512?.update(chunk);
  }
  return { size, sha256: sha256.digest("hex"), sha512: sha512?.digest("base64") };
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
    if (!isAssetName(item.url)) {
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
    if (!isAssetName(parsed.path)) {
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

const verifyAndWriteChecksums = async (
  outputDir: string,
  presentFiles: ReadonlySet<string>,
  {
    expectedManifests = DEFAULT_EXPECTED_MANIFESTS,
    expectedMacZipArches = DEFAULT_EXPECTED_MAC_ZIP_ARCHES,
    expectedLinuxDebArches = DEFAULT_EXPECTED_LINUX_DEB_ARCHES,
    expectedVersion,
    requireBlockmaps = true,
  }: PrepareReleaseAssetsOptions,
): Promise<void> => {
  const digests = new Map<string, FileDigests>();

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
    const raw = await Bun.file(`${outputDir}/${manifestName}`).text();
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

    for (const filename of referenced) {
      if (!presentFiles.has(filename)) {
        throw new Error(`Update manifest ${manifestName} references missing asset: ${filename}`);
      }
      if (!digests.has(filename)) {
        digests.set(filename, await hashFile(`${outputDir}/${filename}`, true));
      }
    }

    for (const entry of manifest.files) {
      const actual = digests.get(entry.url)!;
      if (entry.size !== undefined && actual.size !== entry.size) {
        throw new Error(
          `Asset size mismatch for ${entry.url} in ${manifestName}: expected ${entry.size}, got ${actual.size}`,
        );
      }

      if (actual.sha512 !== entry.sha512) {
        throw new Error(
          `SHA-512 mismatch for ${entry.url} in ${manifestName}: expected ${entry.sha512}, got ${actual.sha512}`,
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
      const actualPathSha512 = digests.get(manifest.path)!.sha512;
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

  const lines: string[] = [];
  for (const name of [...presentFiles].sort((a, b) => a.localeCompare(b))) {
    if (name === CHECKSUMS_FILENAME) continue;
    const digest = digests.get(name) ?? (await hashFile(`${outputDir}/${name}`, false));
    lines.push(`${digest.sha256}  ${name}`);
  }
  await Bun.write(`${outputDir}/${CHECKSUMS_FILENAME}`, `${lines.join("\n")}\n`);
};

export const prepareReleaseAssets = async (
  inputDir: string,
  outputDir: string,
  options: PrepareReleaseAssetsOptions = {},
): Promise<void> => {
  inputDir = absolutePath(inputDir);
  outputDir = absolutePath(outputDir);
  const subdirs = await Array.fromAsync(
    new Bun.Glob("*/").scan({ cwd: inputDir, dot: true, onlyFiles: false, followSymlinks: false }),
  );
  if (subdirs.length === 0) {
    throw new Error(`No artifact subdirectories found in ${inputDir}`);
  }

  await resetOutput(inputDir, outputDir);

  const macManifests: UpdateManifest[] = [];
  const copiedFiles = new Set<string>();

  const files = new Bun.Glob("*");
  for (const subdir of subdirs.sort()) {
    const cwd = `${inputDir}/${subdir}`;
    for await (const name of files.scan({
      cwd,
      dot: true,
      onlyFiles: true,
      followSymlinks: false,
    })) {
      const sourcePath = `${cwd}/${name}`;

      if (name === "latest-mac.yml") {
        macManifests.push(parseManifest(await Bun.file(sourcePath).text(), `${subdir}/${name}`));
        continue;
      }

      if (copiedFiles.has(name)) {
        throw new Error(`Duplicate release artifact filename detected: ${name} (from ${subdir})`);
      }

      await Bun.write(`${outputDir}/${name}`, Bun.file(sourcePath));
      copiedFiles.add(name);
    }
  }

  if (macManifests.length > 0) {
    const mergedMac = mergeMacUpdateManifests(macManifests);
    await Bun.write(`${outputDir}/latest-mac.yml`, `${Bun.YAML.stringify(mergedMac, null, 2)}\n`);
    copiedFiles.add("latest-mac.yml");
  } else if ((options.expectedManifests ?? DEFAULT_EXPECTED_MANIFESTS).includes("latest-mac.yml")) {
    throw new Error("No latest-mac.yml manifests found to merge");
  }

  await verifyAndWriteChecksums(outputDir, copiedFiles, options);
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
  const { inputDir, outputDir, expectedVersion } = parseCliArgs(Bun.argv.slice(2));
  await prepareReleaseAssets(inputDir, outputDir, {
    ...(expectedVersion ? { expectedVersion } : {}),
  });
  console.log(`Prepared and verified release assets in ${absolutePath(outputDir)}`);
}
