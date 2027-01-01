import { describe, expect, setSystemTime, test } from "bun:test";

import {
  buildsFromReleaseAssets,
  fetchLatestBuilds,
  LATEST_RELEASE_URL,
  PLATFORM_BUILDS,
  RELEASES_URL,
} from "../src/lib/releases.js";

const asset = (name: string) => ({
  name,
  browser_download_url: `${RELEASES_URL}/download/v0.7.0/${name}`,
  size: 79_500_000,
});

const windows = asset("Grabbr-0.7.0-win-x64-setup.exe");

describe("release installers", () => {
  test("matches the four installer filenames produced by electron-builder", () => {
    const assets = [
      asset("Grabbr-0.7.0-mac-arm64.dmg"),
      windows,
      asset("Grabbr-0.7.0-linux-x86_64.AppImage"),
      asset("Grabbr-0.7.0-linux-arm64.AppImage"),
    ];
    const builds = buildsFromReleaseAssets(assets.toReversed());
    expect(builds.map((build) => build.downloadUrl)).toEqual(
      assets.map((entry) => entry.browser_download_url),
    );
  });

  test("ignores unrelated or incompatible assets", () => {
    const builds = buildsFromReleaseAssets([
      asset("Grabbr-0.7.0-win-ia32-setup.exe"),
      asset("Grabbr-0.7.0-win-arm64-setup.exe"),
      asset("Grabbr-0.7.0-win-x64-setup.exe.blockmap"),
      asset("Grabbr-0.7.0-linux-arm64.deb"),
      asset("Grabbr-0.7.0-mac-x64.dmg"),
      asset("Grabbr-0.7.0-mac-x64.zip"),
      asset("Other-0.7.0-mac-arm64.dmg"),
    ]);
    expect(builds.every((build) => build.downloadUrl === LATEST_RELEASE_URL)).toBe(true);
  });

  test("skips malformed entries and unsafe download links without dropping good installers", async () => {
    const mac = asset("Grabbr-0.7.0-mac-arm64.dmg");
    const builds = await fetchLatestBuilds(async () =>
      Response.json({
        assets: [
          null,
          { ...windows, name: 1 },
          windows,
          { ...mac, size: -1 },
          { ...mac, size: "large" },
          { ...mac, browser_download_url: windows.browser_download_url },
          { ...mac, browser_download_url: "javascript:void(0)" },
          { ...mac, browser_download_url: `https://example.org/${mac.name}` },
        ],
      }),
    );
    expect(builds.find((build) => build.id === "windows-x64")).toMatchObject({
      downloadUrl: windows.browser_download_url,
      size: "79.5 MB",
    });
    expect(builds.find((build) => build.id === "macos-arm64")?.downloadUrl).toBe(
      LATEST_RELEASE_URL,
    );
  });

  test("requires the resolved installer URL to belong to a release tag", async () => {
    for (const path of ["../other", "%2e%2e/other", "v0.7.0/subfolder", ""]) {
      const browser_download_url = `${RELEASES_URL}/download/${path}/${windows.name}`;
      const builds = await fetchLatestBuilds(async () =>
        Response.json({ assets: [{ ...windows, browser_download_url }] }),
      );
      expect(builds).toEqual(PLATFORM_BUILDS);
    }
  });

  test("shares pending requests and refreshes successful results after five minutes", async () => {
    let calls = 0;
    const fetchRelease = async () => {
      calls++;
      return Response.json({ assets: [windows] });
    };
    try {
      await Promise.all([fetchLatestBuilds(fetchRelease), fetchLatestBuilds(fetchRelease)]);
      await fetchLatestBuilds(fetchRelease);
      expect(calls).toBe(1);
      setSystemTime(Date.now() + 300_001);
      await fetchLatestBuilds(fetchRelease);
      expect(calls).toBe(2);
    } finally {
      setSystemTime();
    }
  });

  test("retries failed requests and releases with no usable installers", async () => {
    const responses = [
      new Response(null, { status: 403 }),
      Response.json({ assets: "invalid" }),
      Response.json({ assets: [asset("SHA256SUMS.txt")] }),
      Response.json({ assets: [windows] }),
    ];
    const fetchRelease = async () => responses.shift()!;
    for (let attempt = 0; attempt < 3; attempt++) {
      expect(await fetchLatestBuilds(fetchRelease)).toEqual(PLATFORM_BUILDS);
    }
    const builds = await fetchLatestBuilds(fetchRelease);
    expect(builds.find((build) => build.id === "windows-x64")?.downloadUrl).toBe(
      windows.browser_download_url,
    );
  });
});
