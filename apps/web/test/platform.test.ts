import { describe, expect, test } from "bun:test";

import { detectPlatform } from "../src/lib/platform.js";
import { PLATFORM_BUILDS } from "../src/lib/releases.js";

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
    expect(result.build?.filename).toBe("macos-arm64-Grabbr.dmg");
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
    expect(result.build?.filename).toBe("macos-arm64-Grabbr.dmg");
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
    expect(result.build?.filename).toBe("macos-x64-Grabbr.dmg");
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
    expect(result.build?.filename).toBe("macos-arm64-Grabbr.dmg");
  });

  test("detects Windows x64", async () => {
    const result = await detectPlatform({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0",
      maxTouchPoints: 0,
    });

    expect(result.os).toBe("windows");
    expect(result.arch).toBe("x64");
    expect(result.build?.filename).toBe("win-x64-Grabbr-Setup.zip");
  });

  test("detects Linux x64 and Linux ARM64", async () => {
    const x64 = await detectPlatform({
      userAgent: "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
      maxTouchPoints: 0,
    });
    expect(x64.os).toBe("linux");
    expect(x64.arch).toBe("x64");
    expect(x64.archConfirmed).toBe(true);
    expect(x64.build?.filename).toBe("linux-x64-Grabbr-Setup.tar.gz");

    const arm64 = await detectPlatform({
      userAgent: "Mozilla/5.0 (X11; Linux aarch64) Chrome/131.0.0.0",
      maxTouchPoints: 0,
    });
    expect(arm64.os).toBe("linux");
    expect(arm64.arch).toBe("arm64");
    expect(arm64.archConfirmed).toBe(true);
    expect(arm64.build?.filename).toBe("linux-arm64-Grabbr-Setup.tar.gz");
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

  test("release catalog contains all 5 official builds with latest download URLs", () => {
    expect(PLATFORM_BUILDS.map((b) => b.filename)).toEqual([
      "macos-arm64-Grabbr.dmg",
      "macos-x64-Grabbr.dmg",
      "win-x64-Grabbr-Setup.zip",
      "linux-x64-Grabbr-Setup.tar.gz",
      "linux-arm64-Grabbr-Setup.tar.gz",
    ]);
  });
});
