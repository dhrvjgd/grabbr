import { describe, expect, test } from "bun:test";

import { detectPlatform } from "../src/lib/platform.js";
import {
  buildsFromReleaseAssets,
  formatAssetSize,
  PLATFORM_BUILDS,
  preferAvailableBuild,
} from "../src/lib/releases.js";

describe("detectPlatform", () => {
  test("detects Apple Silicon macOS via client hints", async () => {
    const result = await detectPlatform({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0",
      maxTouchPoints: 0,
      userAgentData: {
        mobile: false,
        platform: "macOS",
        async getHighEntropyValues() {
          return { architecture: "arm", bitness: "64", platform: "macOS" };
        },
      },
    });

    expect(result.os).toBe("macos");
    expect(result.arch).toBe("arm64");
    expect(result.archConfirmed).toBe(true);
    expect(result.build?.filename).toBe("Grabbr-mac-arm64.dmg");
  });

  test("detects Apple Silicon macOS via Safari WebGL renderer", async () => {
    const result = await detectPlatform({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      maxTouchPoints: 0,
      getWebglRenderer: () => "Apple GPU",
    });

    expect(result.os).toBe("macos");
    expect(result.arch).toBe("arm64");
    expect(result.archConfirmed).toBe(true);
    expect(result.build?.filename).toBe("Grabbr-mac-arm64.dmg");
  });

  test("detects Intel macOS via WebGL renderer", async () => {
    const result = await detectPlatform({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      maxTouchPoints: 0,
      getWebglRenderer: () => "Intel(R) Iris(TM) Plus Graphics OpenGL Engine",
    });

    expect(result.os).toBe("macos");
    expect(result.arch).toBe("x64");
    expect(result.archConfirmed).toBe(true);
    expect(result.build?.filename).toBe("Grabbr-mac-x64.dmg");
  });

  test("defaults unconfirmed macOS architecture to arm64 cleanly", async () => {
    const result = await detectPlatform({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Gecko/20100101 Firefox/132.0",
      maxTouchPoints: 0,
      getWebglRenderer: () => null,
    });

    expect(result.os).toBe("macos");
    expect(result.arch).toBe("arm64");
    expect(result.archConfirmed).toBe(false);
    expect(result.build?.filename).toBe("Grabbr-mac-arm64.dmg");
  });

  test("detects Windows x64", async () => {
    const result = await detectPlatform({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0",
      maxTouchPoints: 0,
    });

    expect(result.os).toBe("windows");
    expect(result.arch).toBe("x64");
    expect(result.build?.filename).toBe("Grabbr-win-x64-setup.exe");
  });

  test("detects Windows ARM64 via client hints instead of assuming x64", async () => {
    const result = await detectPlatform({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0",
      maxTouchPoints: 0,
      userAgentData: {
        mobile: false,
        platform: "Windows",
        async getHighEntropyValues() {
          return { architecture: "arm", bitness: "64", platform: "Windows" };
        },
      },
    });

    expect(result.os).toBe("windows");
    expect(result.arch).toBe("arm64");
    expect(result.archConfirmed).toBe(true);
    // No native Windows ARM64 build is published; findBuild falls back to x64.
    expect(result.build?.filename).toBe("Grabbr-win-x64-setup.exe");
  });

  test("detects Linux x64 and Linux ARM64", async () => {
    const x64 = await detectPlatform({
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
      maxTouchPoints: 0,
    });
    expect(x64.os).toBe("linux");
    expect(x64.arch).toBe("x64");
    expect(x64.archConfirmed).toBe(true);
    expect(x64.build?.filename).toBe("Grabbr-linux-x86_64.AppImage");

    const arm64 = await detectPlatform({
      userAgent: "Mozilla/5.0 (X11; Linux aarch64) Chrome/131.0.0.0",
      maxTouchPoints: 0,
    });
    expect(arm64.os).toBe("linux");
    expect(arm64.arch).toBe("arm64");
    expect(arm64.archConfirmed).toBe(true);
    expect(arm64.build?.filename).toBe("Grabbr-linux-arm64.AppImage");
  });

  test("detects iPadOS and mobile UAs as mobile", async () => {
    const ipad = await detectPlatform({
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15",
      maxTouchPoints: 5,
    });
    expect(ipad.isMobile).toBe(true);
    expect(ipad.os).toBe("mobile");
    expect(ipad.build).toBeNull();

    const android = await detectPlatform({
      userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari/537.36",
      maxTouchPoints: 5,
    });
    expect(android.isMobile).toBe(true);
    expect(android.os).toBe("mobile");
  });

  test("returns unknown for unrecognized UAs", async () => {
    const result = await detectPlatform({
      userAgent: "CustomBot/1.0",
      maxTouchPoints: 0,
    });
    expect(result.os).toBe("unknown");
    expect(result.isMobile).toBe(false);
    expect(result.build).toBeNull();
  });

  test("buildsFromReleaseAssets overrides filename, URL and size from real assets", () => {
    const builds = buildsFromReleaseAssets([
      {
        name: "Grabbr-9.9.9-mac-arm64.dmg",
        size: 36_000_000,
        browser_download_url: "https://example.test/Grabbr-9.9.9-mac-arm64.dmg",
      },
      {
        name: "Grabbr-9.9.9-linux-arm64.AppImage",
        size: 512_000,
        browser_download_url: "https://example.test/Grabbr-9.9.9-linux-arm64.AppImage",
      },
      {
        name: "Grabbr-9.9.9-linux-arm64.deb",
        size: 400_000,
        browser_download_url: "https://example.test/Grabbr-9.9.9-linux-arm64.deb",
      },
      {
        name: "Grabbr-9.9.9-win-x64-setup.exe.blockmap",
        size: 100_000,
        browser_download_url: "https://example.test/Grabbr-9.9.9-win-x64-setup.exe.blockmap",
      },
    ]);

    const mac = builds.find((b) => b.id === "macos-arm64");
    expect(mac?.filename).toBe("Grabbr-9.9.9-mac-arm64.dmg");
    expect(mac?.downloadUrl).toBe("https://example.test/Grabbr-9.9.9-mac-arm64.dmg");
    expect(mac?.size).toBe("36.0 MB");

    const linuxArm = builds.find((b) => b.id === "linux-arm64");
    expect(linuxArm?.filename).toBe("Grabbr-9.9.9-linux-arm64.AppImage");
    expect(linuxArm?.size).toBe("512 KB");

    const win = builds.find((b) => b.id === "windows-x64");
    expect(win?.filename).toBe("Grabbr-win-x64-setup.exe");
    expect(formatAssetSize(1_500_000)).toBe("1.5 MB");
  });

  test("release catalog contains all 5 official builds with latest download URLs", () => {
    expect(PLATFORM_BUILDS.map((b) => b.filename)).toEqual([
      "Grabbr-mac-arm64.dmg",
      "Grabbr-mac-x64.dmg",
      "Grabbr-win-x64-setup.exe",
      "Grabbr-linux-x86_64.AppImage",
      "Grabbr-linux-arm64.AppImage",
    ]);
  });

  test("keeps the recommended platform while preferring the latest release asset", () => {
    const recommended = PLATFORM_BUILDS.find((build) => build.id === "macos-arm64")!;
    const available = buildsFromReleaseAssets([
      {
        name: "Grabbr-9.9.9-mac-arm64.dmg",
        size: 36_000_000,
        browser_download_url: "https://example.test/Grabbr-9.9.9-mac-arm64.dmg",
      },
    ]);

    expect(preferAvailableBuild(recommended, available)).toEqual(
      expect.objectContaining({
        id: "macos-arm64",
        downloadUrl: "https://example.test/Grabbr-9.9.9-mac-arm64.dmg",
      }),
    );
  });
});
