import { describe, expect, test } from "bun:test";

import {
  mergeMacUpdateManifests,
  prepareReleaseAssets,
} from "../../../.github/scripts/prepare-release-assets.ts";

const makeTempDir = (): string => {
  const temp = Bun.env.TMPDIR || Bun.env.TEMP || Bun.env.TMP || "/tmp";
  return Bun.fileURLToPath(Bun.pathToFileURL(`${temp}/grabbr release-${crypto.randomUUID()}`));
};

const sha512 = (content: string): string => Bun.SHA512.hash(content, "base64");
const sha256 = (content: string): string => Bun.SHA256.hash(content, "hex");

const writeArtifact = (root: string, group: string, name: string, content: string) =>
  Bun.write(`${root}/${group}/${name}`, content);

const writeFullReleaseSet = async (input: string, version = "0.6.0"): Promise<void> => {
  const armZip = "arm-zip";
  const armDmg = "arm-dmg!!";
  const x64Zip = "x64-zip!";
  const x64Dmg = "x64-dmg!!!";
  const appImg = "appimg";
  const armImg = "armimg";
  const winExe = "winexe";

  await writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.zip`, armZip);
  await writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.zip.blockmap`, "bm");
  await writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.dmg`, armDmg);
  await writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.dmg.blockmap`, "bm");
  await writeArtifact(
    input,
    "grabbr-macos-26",
    "latest-mac.yml",
    [
      `version: ${version}`,
      "files:",
      `  - url: Grabbr-${version}-mac-arm64.zip`,
      `    sha512: ${sha512(armZip)}`,
      `    size: ${armZip.length}`,
      `  - url: Grabbr-${version}-mac-arm64.dmg`,
      `    sha512: ${sha512(armDmg)}`,
      `    size: ${armDmg.length}`,
      `path: Grabbr-${version}-mac-arm64.zip`,
      `sha512: ${sha512(armZip)}`,
      "releaseDate: '2026-12-23T10:00:00.000Z'",
    ].join("\n"),
  );

  await writeArtifact(input, "grabbr-macos-26-intel", `Grabbr-${version}-mac-x64.zip`, x64Zip);
  await writeArtifact(
    input,
    "grabbr-macos-26-intel",
    `Grabbr-${version}-mac-x64.zip.blockmap`,
    "bm",
  );
  await writeArtifact(input, "grabbr-macos-26-intel", `Grabbr-${version}-mac-x64.dmg`, x64Dmg);
  await writeArtifact(
    input,
    "grabbr-macos-26-intel",
    `Grabbr-${version}-mac-x64.dmg.blockmap`,
    "bm",
  );
  await writeArtifact(
    input,
    "grabbr-macos-26-intel",
    "latest-mac.yml",
    [
      `version: ${version}`,
      "files:",
      `  - url: Grabbr-${version}-mac-x64.zip`,
      `    sha512: ${sha512(x64Zip)}`,
      `    size: ${x64Zip.length}`,
      `  - url: Grabbr-${version}-mac-x64.dmg`,
      `    sha512: ${sha512(x64Dmg)}`,
      `    size: ${x64Dmg.length}`,
      `path: Grabbr-${version}-mac-x64.zip`,
      `sha512: ${sha512(x64Zip)}`,
      "releaseDate: '2026-12-23T10:01:00.000Z'",
    ].join("\n"),
  );

  await writeArtifact(
    input,
    "grabbr-ubuntu-latest",
    `Grabbr-${version}-linux-x86_64.AppImage`,
    appImg,
  );
  await writeArtifact(
    input,
    "grabbr-ubuntu-latest",
    `Grabbr-${version}-linux-amd64.deb`,
    "amd64-deb",
  );
  await writeArtifact(
    input,
    "grabbr-ubuntu-latest",
    "latest-linux.yml",
    [
      `version: ${version}`,
      "files:",
      `  - url: Grabbr-${version}-linux-x86_64.AppImage`,
      `    sha512: ${sha512(appImg)}`,
      `    size: ${appImg.length}`,
      `path: Grabbr-${version}-linux-x86_64.AppImage`,
      `sha512: ${sha512(appImg)}`,
    ].join("\n"),
  );

  await writeArtifact(
    input,
    "grabbr-ubuntu-24.04-arm",
    `Grabbr-${version}-linux-arm64.AppImage`,
    armImg,
  );
  await writeArtifact(
    input,
    "grabbr-ubuntu-24.04-arm",
    `Grabbr-${version}-linux-arm64.deb`,
    "arm64-deb",
  );
  await writeArtifact(
    input,
    "grabbr-ubuntu-24.04-arm",
    "latest-linux-arm64.yml",
    [
      `version: ${version}`,
      "files:",
      `  - url: Grabbr-${version}-linux-arm64.AppImage`,
      `    sha512: ${sha512(armImg)}`,
      `    size: ${armImg.length}`,
      `path: Grabbr-${version}-linux-arm64.AppImage`,
      `sha512: ${sha512(armImg)}`,
    ].join("\n"),
  );

  await writeArtifact(
    input,
    "grabbr-windows-latest",
    `Grabbr-${version}-win-x64-setup.exe`,
    winExe,
  );
  await writeArtifact(
    input,
    "grabbr-windows-latest",
    `Grabbr-${version}-win-x64-setup.exe.blockmap`,
    "bm",
  );
  await writeArtifact(
    input,
    "grabbr-windows-latest",
    "latest.yml",
    [
      `version: ${version}`,
      "files:",
      `  - url: Grabbr-${version}-win-x64-setup.exe`,
      `    sha512: ${sha512(winExe)}`,
      `    size: ${winExe.length}`,
      `path: Grabbr-${version}-win-x64-setup.exe`,
      `sha512: ${sha512(winExe)}`,
    ].join("\n"),
  );
};

describe("prepare-release-assets", () => {
  test("merges arm64 and x64 latest-mac.yml keeping both zips first and preserving metadata", () => {
    const merged = mergeMacUpdateManifests([
      {
        version: "0.5.1",
        files: [
          { url: "Grabbr-0.5.1-mac-x64.dmg", sha512: "dmg-x64", size: 20 },
          { url: "Grabbr-0.5.1-mac-x64.zip", sha512: "zip-x64", size: 10 },
        ],
        path: "Grabbr-0.5.1-mac-x64.zip",
        sha512: "zip-x64",
        releaseDate: "2026-12-23T10:00:00.000Z",
      },
      {
        version: "0.5.1",
        files: [
          { url: "Grabbr-0.5.1-mac-arm64.zip", sha512: "zip-arm64", size: 11 },
          { url: "Grabbr-0.5.1-mac-arm64.dmg", sha512: "dmg-arm64", size: 21 },
        ],
        path: "Grabbr-0.5.1-mac-arm64.zip",
        sha512: "zip-arm64",
        releaseDate: "2026-12-23T10:05:00.000Z",
      },
    ]);

    expect(merged.version).toBe("0.5.1");
    expect(merged.path).toBe("Grabbr-0.5.1-mac-arm64.zip");
    expect(merged.sha512).toBe("zip-arm64");
    expect(merged.releaseDate).toBe("2026-12-23T10:05:00.000Z");
    expect(merged.files.map((file) => file.url)).toEqual([
      "Grabbr-0.5.1-mac-arm64.zip",
      "Grabbr-0.5.1-mac-x64.zip",
      "Grabbr-0.5.1-mac-arm64.dmg",
      "Grabbr-0.5.1-mac-x64.dmg",
    ]);
  });

  test("rejects invalid releaseDate when merging latest-mac.yml", () => {
    expect(() =>
      mergeMacUpdateManifests([
        {
          version: "0.6.0",
          files: [{ url: "Grabbr-0.6.0-mac-arm64.zip", sha512: "x", size: 1 }],
          releaseDate: "not-a-date",
        },
      ]),
    ).toThrow("Invalid releaseDate");
  });

  test("prepares release-dist, verifies SHA-512/size/blockmaps/debs, and writes SHA256SUMS.txt", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;
      await writeFullReleaseSet(input, "0.6.0");

      await prepareReleaseAssets(input, output, { expectedVersion: "0.6.0" });

      const mergedYaml = await Bun.file(`${output}/latest-mac.yml`).text();
      const parsed = Bun.YAML.parse(mergedYaml) as {
        version: string;
        path: string;
        files: Array<{ url: string }>;
      };
      expect(parsed.version).toBe("0.6.0");
      expect(parsed.path).toBe("Grabbr-0.6.0-mac-arm64.zip");
      expect(parsed.files.map((file) => file.url)).toEqual([
        "Grabbr-0.6.0-mac-arm64.zip",
        "Grabbr-0.6.0-mac-x64.zip",
        "Grabbr-0.6.0-mac-arm64.dmg",
        "Grabbr-0.6.0-mac-x64.dmg",
      ]);

      const sums = await Bun.file(`${output}/SHA256SUMS.txt`).text();
      expect(sums).toContain(`${sha256("amd64-deb")}  Grabbr-0.6.0-linux-amd64.deb`);
      expect(sums).toContain(`${sha256("arm64-deb")}  Grabbr-0.6.0-linux-arm64.deb`);
      expect(sums).not.toContain("SHA256SUMS.txt");
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("refuses to clear the input directory, its ancestors, or its build folders", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      await writeArtifact(input, "runner", "artifact.zip", "original");
      for (const output of [input, `${input}/runner/..`, root, `${input}/runner`]) {
        await expect(prepareReleaseAssets(input, output)).rejects.toThrow(
          "Unsafe release output directory",
        );
        expect(await Bun.file(`${input}/runner/artifact.zip`).text()).toBe("original");
      }
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("handles CLI paths with spaces and leading dashes and protects the working directory", async () => {
    const root = makeTempDir();
    try {
      await writeFullReleaseSet(`${root}/-release input`);
      const cwd = `${root}/cli`;
      await Bun.write(`${cwd}/marker`, "preserve");
      const script = Bun.fileURLToPath(
        import.meta.resolve("../../../.github/scripts/prepare-release-assets.ts"),
      );
      const run = (output: string) =>
        Bun.spawnSync(
          [Bun.argv[0]!, script, "../-release input", output, "--expected-version", "0.6.0"],
          { cwd },
        );
      const result = run("-release output");
      expect(result.exitCode).toBe(0);
      expect(await Bun.file(`${cwd}/-release output/SHA256SUMS.txt`).exists()).toBe(true);
      const invalid = run(".");
      expect(invalid.exitCode).not.toBe(0);
      expect(invalid.stderr.toString()).toContain("Unsafe release output directory");
      expect(await Bun.file(`${cwd}/marker`).text()).toBe("preserve");
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("hashes binary installers across chunk boundaries and checks their exact byte count", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;
      const bytes = new Uint8Array(2 * 1024 * 1024 + 17).fill(0xff);
      bytes.set([0, 1, 2], bytes.length - 3);
      const expected512 = new Uint8Array(await crypto.subtle.digest("SHA-512", bytes)).toBase64();
      const expected256 = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).toHex();
      const filename = "Grabbr-0.6.0-win-x64-setup.exe";
      const path = `${input}/windows/${filename}`;
      const manifest = {
        version: "0.6.0",
        files: [{ url: filename, sha512: expected512, size: bytes.length }],
      };
      const options = {
        expectedManifests: ["latest.yml"],
        expectedLinuxDebArches: [],
        requireBlockmaps: false,
      };
      await Bun.write(path, bytes);
      await writeArtifact(input, "windows", "latest.yml", Bun.YAML.stringify(manifest));
      await prepareReleaseAssets(input, output, options);
      const sums = await Bun.file(`${output}/SHA256SUMS.txt`).text();
      expect(sums).toContain(`${expected256}  ${filename}`);
      await Bun.write(path, bytes.subarray(0, bytes.length - 1));
      await expect(prepareReleaseAssets(input, output, options)).rejects.toThrow(
        "Asset size mismatch",
      );
      expect(await Bun.file(`${output}/SHA256SUMS.txt`).exists()).toBe(false);
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("fails when SHA-512 digest does not match artifact bytes", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;
      await writeFullReleaseSet(input, "0.6.0");
      await writeArtifact(
        input,
        "grabbr-windows-latest",
        "Grabbr-0.6.0-win-x64-setup.exe",
        "tamper",
      );

      await expect(
        prepareReleaseAssets(input, output, { expectedVersion: "0.6.0" }),
      ).rejects.toThrow("SHA-512 mismatch for Grabbr-0.6.0-win-x64-setup.exe");
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("fails when manifest version does not match expectedVersion", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;
      await writeFullReleaseSet(input, "0.6.0");

      await expect(
        prepareReleaseAssets(input, output, { expectedVersion: "0.7.0" }),
      ).rejects.toThrow("Version mismatch");
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("fails when a required Linux .deb or blockmap is missing", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;
      await writeFullReleaseSet(input, "0.6.0");
      await Bun.file(`${input}/grabbr-ubuntu-24.04-arm/Grabbr-0.6.0-linux-arm64.deb`).delete();

      await expect(prepareReleaseAssets(input, output)).rejects.toThrow(
        'Missing required Linux .deb artifact for arch "arm64"',
      );

      await writeArtifact(
        input,
        "grabbr-ubuntu-24.04-arm",
        "Grabbr-0.6.0-linux-arm64.deb",
        "arm64-deb",
      );
      await Bun.file(
        `${input}/grabbr-windows-latest/Grabbr-0.6.0-win-x64-setup.exe.blockmap`,
      ).delete();

      await expect(prepareReleaseAssets(input, output)).rejects.toThrow(
        "Missing blockmap artifact Grabbr-0.6.0-win-x64-setup.exe.blockmap",
      );
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("fails when a manifest references a missing zip artifact or unsafe path", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;

      await writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac-arm64.dmg", "arm-dmg");
      await writeArtifact(
        input,
        "grabbr-macos-26",
        "latest-mac.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-mac-arm64.zip",
          `    sha512: ${sha512("arm-zip")}`,
          "    size: 7",
          "path: Grabbr-0.5.1-mac-arm64.zip",
          `sha512: ${sha512("arm-zip")}`,
        ].join("\n"),
      );

      await expect(
        prepareReleaseAssets(input, output, {
          expectedManifests: ["latest-mac.yml"],
          expectedMacZipArches: ["arm64"],
          expectedLinuxDebArches: [],
          requireBlockmaps: false,
        }),
      ).rejects.toThrow("missing asset: Grabbr-0.5.1-mac-arm64.zip");

      const badInput = `${root}/bad-in`;
      for (const filename of ["../escape.zip", "..\\escape.zip", "C:escape.zip"]) {
        await writeArtifact(
          badInput,
          "grabbr-macos-26",
          "latest-mac.yml",
          ["version: 0.5.1", "files:", `  - url: ${filename}`, `    sha512: ${sha512("x")}`].join(
            "\n",
          ),
        );
        await expect(
          prepareReleaseAssets(badInput, `${root}/bad-out`, {
            expectedManifests: ["latest-mac.yml"],
            expectedMacZipArches: [],
            expectedLinuxDebArches: [],
            requireBlockmaps: false,
          }),
        ).rejects.toThrow("unsafe filename");
      }
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("fails when latest-mac.yml is missing one of the macOS architectures", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;
      const armZip = "arm-zip";

      await writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac-arm64.zip", armZip);
      await writeArtifact(
        input,
        "grabbr-macos-26",
        "latest-mac.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-mac-arm64.zip",
          `    sha512: ${sha512(armZip)}`,
          `    size: ${armZip.length}`,
          "path: Grabbr-0.5.1-mac-arm64.zip",
          `sha512: ${sha512(armZip)}`,
        ].join("\n"),
      );

      await expect(
        prepareReleaseAssets(input, output, {
          expectedManifests: ["latest-mac.yml"],
          expectedMacZipArches: ["arm64", "x64"],
          expectedLinuxDebArches: [],
          requireBlockmaps: false,
        }),
      ).rejects.toThrow('missing a .zip update artifact for macOS arch "x64"');
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });

  test("fails when two runners produce duplicate non-merged artifact filenames", async () => {
    const root = makeTempDir();
    try {
      const input = `${root}/in`;
      const output = `${root}/out`;

      await writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac.zip", "one");
      await writeArtifact(input, "grabbr-macos-26-intel", "Grabbr-0.5.1-mac.zip", "two");

      await expect(
        prepareReleaseAssets(input, output, {
          expectedManifests: [],
          expectedMacZipArches: [],
          expectedLinuxDebArches: [],
          requireBlockmaps: false,
        }),
      ).rejects.toThrow("Duplicate release artifact filename detected: Grabbr-0.5.1-mac.zip");
    } finally {
      await Bun.$`rm -rf ${root}`;
    }
  });
});
