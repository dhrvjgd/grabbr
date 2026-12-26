import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  mergeMacUpdateManifests,
  prepareReleaseAssets,
} from "../../../.github/scripts/prepare-release-assets.ts";

const makeTempDir = (): string => mkdtempSync(join(tmpdir(), "grabbr-release-assets-"));

const sha512 = (content: string): string => createHash("sha512").update(content).digest("base64");
const sha256 = (content: string): string => createHash("sha256").update(content).digest("hex");

const writeArtifact = (root: string, group: string, name: string, content: string): void => {
  const dir = join(root, group);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content, "utf8");
};

const writeFullReleaseSet = (input: string, version = "0.6.0"): void => {
  const armZip = "arm-zip";
  const armDmg = "arm-dmg!!";
  const x64Zip = "x64-zip!";
  const x64Dmg = "x64-dmg!!!";
  const appImg = "appimg";
  const armImg = "armimg";
  const winExe = "winexe";

  writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.zip`, armZip);
  writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.zip.blockmap`, "bm");
  writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.dmg`, armDmg);
  writeArtifact(input, "grabbr-macos-26", `Grabbr-${version}-mac-arm64.dmg.blockmap`, "bm");
  writeArtifact(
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

  writeArtifact(input, "grabbr-macos-26-intel", `Grabbr-${version}-mac-x64.zip`, x64Zip);
  writeArtifact(input, "grabbr-macos-26-intel", `Grabbr-${version}-mac-x64.zip.blockmap`, "bm");
  writeArtifact(input, "grabbr-macos-26-intel", `Grabbr-${version}-mac-x64.dmg`, x64Dmg);
  writeArtifact(input, "grabbr-macos-26-intel", `Grabbr-${version}-mac-x64.dmg.blockmap`, "bm");
  writeArtifact(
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

  writeArtifact(input, "grabbr-ubuntu-latest", `Grabbr-${version}-linux-x86_64.AppImage`, appImg);
  writeArtifact(input, "grabbr-ubuntu-latest", `Grabbr-${version}-linux-amd64.deb`, "amd64-deb");
  writeArtifact(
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

  writeArtifact(input, "grabbr-ubuntu-24.04-arm", `Grabbr-${version}-linux-arm64.AppImage`, armImg);
  writeArtifact(input, "grabbr-ubuntu-24.04-arm", `Grabbr-${version}-linux-arm64.deb`, "arm64-deb");
  writeArtifact(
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

  writeArtifact(input, "grabbr-windows-latest", `Grabbr-${version}-win-x64-setup.exe`, winExe);
  writeArtifact(
    input,
    "grabbr-windows-latest",
    `Grabbr-${version}-win-x64-setup.exe.blockmap`,
    "bm",
  );
  writeArtifact(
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

  test("prepares release-dist, verifies SHA-512/size/blockmaps/debs, and writes SHA256SUMS.txt", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");
      writeFullReleaseSet(input, "0.6.0");

      prepareReleaseAssets(input, output, { expectedVersion: "0.6.0" });

      const mergedYaml = readFileSync(join(output, "latest-mac.yml"), "utf8");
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

      const sums = readFileSync(join(output, "SHA256SUMS.txt"), "utf8");
      expect(sums).toContain(`${sha256("amd64-deb")}  Grabbr-0.6.0-linux-amd64.deb`);
      expect(sums).toContain(`${sha256("arm64-deb")}  Grabbr-0.6.0-linux-arm64.deb`);
      expect(sums).not.toContain("SHA256SUMS.txt");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when SHA-512 digest does not match artifact bytes", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");
      writeFullReleaseSet(input, "0.6.0");
      writeArtifact(input, "grabbr-windows-latest", "Grabbr-0.6.0-win-x64-setup.exe", "tamper");

      expect(() => prepareReleaseAssets(input, output, { expectedVersion: "0.6.0" })).toThrow(
        "SHA-512 mismatch for Grabbr-0.6.0-win-x64-setup.exe",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when manifest version does not match expectedVersion", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");
      writeFullReleaseSet(input, "0.6.0");

      expect(() => prepareReleaseAssets(input, output, { expectedVersion: "0.7.0" })).toThrow(
        "Version mismatch",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when a required Linux .deb or blockmap is missing", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");
      writeFullReleaseSet(input, "0.6.0");
      rmSync(join(input, "grabbr-ubuntu-24.04-arm", "Grabbr-0.6.0-linux-arm64.deb"));

      expect(() => prepareReleaseAssets(input, output)).toThrow(
        'Missing required Linux .deb artifact for arch "arm64"',
      );

      writeArtifact(input, "grabbr-ubuntu-24.04-arm", "Grabbr-0.6.0-linux-arm64.deb", "arm64-deb");
      rmSync(join(input, "grabbr-windows-latest", "Grabbr-0.6.0-win-x64-setup.exe.blockmap"));

      expect(() => prepareReleaseAssets(input, output)).toThrow(
        "Missing blockmap artifact Grabbr-0.6.0-win-x64-setup.exe.blockmap",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when a manifest references a missing zip artifact or unsafe path", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");

      writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac-arm64.dmg", "arm-dmg");
      writeArtifact(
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

      expect(() =>
        prepareReleaseAssets(input, output, {
          expectedManifests: ["latest-mac.yml"],
          expectedMacZipArches: ["arm64"],
          expectedLinuxDebArches: [],
          requireBlockmaps: false,
        }),
      ).toThrow("missing asset: Grabbr-0.5.1-mac-arm64.zip");

      const badInput = join(root, "bad-in");
      writeArtifact(
        badInput,
        "grabbr-macos-26",
        "latest-mac.yml",
        ["version: 0.5.1", "files:", "  - url: ../escape.zip", `    sha512: ${sha512("x")}`].join(
          "\n",
        ),
      );
      expect(() =>
        prepareReleaseAssets(badInput, join(root, "bad-out"), {
          expectedManifests: ["latest-mac.yml"],
          expectedMacZipArches: [],
          expectedLinuxDebArches: [],
          requireBlockmaps: false,
        }),
      ).toThrow("unsafe filename");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when latest-mac.yml is missing one of the macOS architectures", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");
      const armZip = "arm-zip";

      writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac-arm64.zip", armZip);
      writeArtifact(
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

      expect(() =>
        prepareReleaseAssets(input, output, {
          expectedManifests: ["latest-mac.yml"],
          expectedMacZipArches: ["arm64", "x64"],
          expectedLinuxDebArches: [],
          requireBlockmaps: false,
        }),
      ).toThrow('missing a .zip update artifact for macOS arch "x64"');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when two runners produce duplicate non-merged artifact filenames", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");

      writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac.zip", "one");
      writeArtifact(input, "grabbr-macos-26-intel", "Grabbr-0.5.1-mac.zip", "two");

      expect(() =>
        prepareReleaseAssets(input, output, {
          expectedManifests: [],
          expectedMacZipArches: [],
          expectedLinuxDebArches: [],
          requireBlockmaps: false,
        }),
      ).toThrow("Duplicate release artifact filename detected: Grabbr-0.5.1-mac.zip");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
