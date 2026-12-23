import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  mergeMacUpdateManifests,
  prepareReleaseAssets,
} from "../../../.github/scripts/prepare-release-assets.ts";

const makeTempDir = (): string => mkdtempSync(join(tmpdir(), "grabbr-release-assets-"));

const writeArtifact = (root: string, group: string, name: string, content: string): void => {
  const dir = join(root, group);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), content, "utf8");
};

describe("prepare-release-assets", () => {
  test("merges arm64 and x64 latest-mac.yml keeping both zips first and preserving metadata", () => {
    const merged = mergeMacUpdateManifests([
      {
        version: "0.5.1",
        files: [
          {
            url: "Grabbr-0.5.1-mac-x64.dmg",
            sha512: "dmg-x64",
            size: 20,
          },
          {
            url: "Grabbr-0.5.1-mac-x64.zip",
            sha512: "zip-x64",
            size: 10,
          },
        ],
        path: "Grabbr-0.5.1-mac-x64.zip",
        sha512: "zip-x64",
        releaseDate: "2026-12-23T10:00:00.000Z",
      },
      {
        version: "0.5.1",
        files: [
          {
            url: "Grabbr-0.5.1-mac-arm64.zip",
            sha512: "zip-arm64",
            size: 11,
          },
          {
            url: "Grabbr-0.5.1-mac-arm64.dmg",
            sha512: "dmg-arm64",
            size: 21,
          },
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

  test("prepares release-dist and verifies every referenced artifact and size", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");

      writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac-arm64.zip", "arm-zip");
      writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac-arm64.dmg", "arm-dmg!!");
      writeArtifact(
        input,
        "grabbr-macos-26",
        "latest-mac.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-mac-arm64.zip",
          "    sha512: aaa",
          `    size: ${"arm-zip".length}`,
          "  - url: Grabbr-0.5.1-mac-arm64.dmg",
          "    sha512: bbb",
          `    size: ${"arm-dmg!!".length}`,
          "path: Grabbr-0.5.1-mac-arm64.zip",
          "sha512: aaa",
          "releaseDate: '2026-12-23T10:00:00.000Z'",
        ].join("\n"),
      );

      writeArtifact(input, "grabbr-macos-26-intel", "Grabbr-0.5.1-mac-x64.zip", "x64-zip!");
      writeArtifact(input, "grabbr-macos-26-intel", "Grabbr-0.5.1-mac-x64.dmg", "x64-dmg!!!");
      writeArtifact(
        input,
        "grabbr-macos-26-intel",
        "latest-mac.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-mac-x64.zip",
          "    sha512: ccc",
          `    size: ${"x64-zip!".length}`,
          "  - url: Grabbr-0.5.1-mac-x64.dmg",
          "    sha512: ddd",
          `    size: ${"x64-dmg!!!".length}`,
          "path: Grabbr-0.5.1-mac-x64.zip",
          "sha512: ccc",
          "releaseDate: '2026-12-23T10:01:00.000Z'",
        ].join("\n"),
      );

      writeArtifact(input, "grabbr-ubuntu-latest", "Grabbr-0.5.1-linux-x86_64.AppImage", "appimg");
      writeArtifact(
        input,
        "grabbr-ubuntu-latest",
        "latest-linux.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-linux-x86_64.AppImage",
          "    sha512: eee",
          `    size: ${"appimg".length}`,
          "path: Grabbr-0.5.1-linux-x86_64.AppImage",
          "sha512: eee",
        ].join("\n"),
      );

      writeArtifact(
        input,
        "grabbr-ubuntu-24.04-arm",
        "Grabbr-0.5.1-linux-arm64.AppImage",
        "armimg",
      );
      writeArtifact(
        input,
        "grabbr-ubuntu-24.04-arm",
        "latest-linux-arm64.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-linux-arm64.AppImage",
          "    sha512: fff",
          `    size: ${"armimg".length}`,
          "path: Grabbr-0.5.1-linux-arm64.AppImage",
          "sha512: fff",
        ].join("\n"),
      );

      writeArtifact(input, "grabbr-windows-latest", "Grabbr-0.5.1-win-x64-setup.exe", "winexe");
      writeArtifact(
        input,
        "grabbr-windows-latest",
        "latest.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-win-x64-setup.exe",
          "    sha512: ggg",
          `    size: ${"winexe".length}`,
          "path: Grabbr-0.5.1-win-x64-setup.exe",
          "sha512: ggg",
        ].join("\n"),
      );

      prepareReleaseAssets(input, output);

      const mergedYaml = readFileSync(join(output, "latest-mac.yml"), "utf8");
      const parsed = Bun.YAML.parse(mergedYaml) as {
        version: string;
        path: string;
        files: Array<{ url: string }>;
      };
      expect(parsed.version).toBe("0.5.1");
      expect(parsed.path).toBe("Grabbr-0.5.1-mac-arm64.zip");
      expect(parsed.files.map((file) => file.url)).toEqual([
        "Grabbr-0.5.1-mac-arm64.zip",
        "Grabbr-0.5.1-mac-x64.zip",
        "Grabbr-0.5.1-mac-arm64.dmg",
        "Grabbr-0.5.1-mac-x64.dmg",
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when a manifest references a missing zip artifact", () => {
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
          "    sha512: aaa",
          "    size: 7",
          "path: Grabbr-0.5.1-mac-arm64.zip",
          "sha512: aaa",
        ].join("\n"),
      );

      expect(() =>
        prepareReleaseAssets(input, output, {
          expectedManifests: ["latest-mac.yml"],
          expectedMacZipArches: ["arm64"],
        }),
      ).toThrow("missing asset: Grabbr-0.5.1-mac-arm64.zip");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when latest-mac.yml is missing one of the macOS architectures", () => {
    const root = makeTempDir();
    try {
      const input = join(root, "in");
      const output = join(root, "out");

      writeArtifact(input, "grabbr-macos-26", "Grabbr-0.5.1-mac-arm64.zip", "arm-zip");
      writeArtifact(
        input,
        "grabbr-macos-26",
        "latest-mac.yml",
        [
          "version: 0.5.1",
          "files:",
          "  - url: Grabbr-0.5.1-mac-arm64.zip",
          "    sha512: aaa",
          `    size: ${"arm-zip".length}`,
          "path: Grabbr-0.5.1-mac-arm64.zip",
          "sha512: aaa",
        ].join("\n"),
      );

      expect(() =>
        prepareReleaseAssets(input, output, {
          expectedManifests: ["latest-mac.yml"],
          expectedMacZipArches: ["arm64", "x64"],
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
        }),
      ).toThrow("Duplicate release artifact filename detected: Grabbr-0.5.1-mac.zip");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
