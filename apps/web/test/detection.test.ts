import { describe, expect, test } from "bun:test";

import { detectPlatform } from "../src/lib/platform.js";

describe("installer recommendations", () => {
  test("recognizes a tablet reporting a desktop user agent", async () => {
    const result = await detectPlatform({
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0.0.0",
      maxTouchPoints: 5,
      userAgentData: { platform: "Android", mobile: false },
    });

    expect(result.isMobile).toBe(true);
    expect(result.build).toBeNull();
  });

  test.each(["CrOS x86_64 16151.0.0", "FreeBSD amd64"])(
    "does not treat X11 on %s as Linux",
    async (platform) => {
      const result = await detectPlatform({
        userAgent: `Mozilla/5.0 (X11; ${platform})`,
        maxTouchPoints: 0,
      });
      expect(result.os).toBe("unknown");
      expect(result.build).toBeNull();
    },
  );

  test("checks bitness before recommending a 64-bit installer", async () => {
    const result = await detectPlatform({
      userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
      maxTouchPoints: 0,
      userAgentData: {
        async getHighEntropyValues(hints) {
          return { architecture: "x86", bitness: hints.includes("bitness") ? "32" : undefined };
        },
      },
    });

    expect(result.os).toBe("linux");
    expect(result.archConfirmed).toBe(false);
    expect(result.build).toBeNull();
  });

  test.each(["armv7l", "i686", "riscv64"])(
    "avoids incompatible Linux builds on %s",
    async (arch) => {
      const result = await detectPlatform({
        userAgent: `Mozilla/5.0 (X11; Linux ${arch})`,
        maxTouchPoints: 0,
      });
      expect(result.build).toBeNull();
    },
  );

  test.each(["Windows NT 10.0; Win32", "Windows NT 10.0; ARM", "X11; Linux i686"])(
    "does not recommend a 64-bit installer when hints omit bitness on %s",
    async (platform) => {
      const result = await detectPlatform({
        userAgent: `Mozilla/5.0 (${platform})`,
        maxTouchPoints: 0,
        userAgentData: {
          async getHighEntropyValues() {
            return { architecture: platform.includes("ARM") ? "arm" : "x86" };
          },
        },
      });
      expect(result.build).toBeNull();
    },
  );

  test("skips WebGL when the user agent identifies the Mac CPU and hints are blocked", async () => {
    const result = await detectPlatform({
      userAgent: "Mozilla/5.0 (Macintosh; ARM64 Mac OS X 14_5)",
      maxTouchPoints: 0,
      userAgentData: {
        async getHighEntropyValues() {
          throw new Error("Blocked");
        },
      },
      getWebglRenderer() {
        throw new Error("Unexpected WebGL probe");
      },
    });
    expect(result.build?.id).toBe("macos-arm64");
    expect(result.archConfirmed).toBe(true);
  });
});
