import { findBuild, type PlatformArch, type PlatformBuild, type PlatformOS } from "./releases.js";

export type DetectedOS = PlatformOS | "mobile" | "unknown";

export interface PlatformDetectionResult {
  readonly os: DetectedOS;
  readonly arch: PlatformArch | "unknown";
  readonly archConfirmed: boolean;
  readonly isMobile: boolean;
  readonly build: PlatformBuild | null;
}

export interface NavigatorUAData {
  readonly mobile?: boolean;
  readonly platform?: string;
  getHighEntropyValues?(hints: readonly string[]): Promise<{
    readonly architecture?: string;
    readonly bitness?: string;
    readonly platform?: string;
  }>;
}

export interface PlatformProbe {
  readonly userAgent: string;
  readonly maxTouchPoints: number;
  readonly userAgentData?: NavigatorUAData;
  readonly getWebglRenderer?: () => string | null;
}

const readBrowserWebglRenderer = (): string | null => {
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl") ??
      canvas.getContext("experimental-webgl")) as WebGLRenderingContext | null;
    if (!gl) return null;
    try {
      const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
      if (debugInfo) {
        const value = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL);
        return typeof value === "string" ? value : null;
      }
    } finally {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    // WebGL blocked or unavailable.
  }
  return null;
};

const browserProbe = (): PlatformProbe => ({
  userAgent: navigator.userAgent,
  maxTouchPoints: navigator.maxTouchPoints ?? 0,
  userAgentData: (navigator as Navigator & { userAgentData?: NavigatorUAData }).userAgentData,
  getWebglRenderer: readBrowserWebglRenderer,
});

const detectOS = ({ userAgent, userAgentData, maxTouchPoints }: PlatformProbe): DetectedOS => {
  const hint = userAgentData?.platform;
  if (userAgentData?.mobile || /^(Android|iOS|iPadOS)$/i.test(hint ?? "")) return "mobile";

  // iPadOS 13+ reports "Macintosh" in UA but has multi-touch capability.
  if (/Macintosh/i.test(userAgent) && maxTouchPoints > 1) return "mobile";
  if (/Android|iPhone|iPod|iPad|Mobile|BlackBerry|Opera Mini/i.test(userAgent)) {
    return "mobile";
  }

  // X11 alone also matches ChromeOS and BSD, which can't use the Linux installer.
  const platform = hint || userAgent;
  if (/macOS|Macintosh|Mac OS X/i.test(platform)) return "macos";
  if (/Windows/i.test(platform)) return "windows";
  if (/Linux/i.test(platform)) return "linux";
  return "unknown";
};

const detectArchitecture = async (
  probe: PlatformProbe,
  os: PlatformOS,
): Promise<{ readonly arch: PlatformArch; readonly confirmed: boolean } | null> => {
  const unsupportedCpu =
    /\b(win32|arm|armv\d\w*|i[3-6]86|x86(?!-64)|riscv\w*|ppc\w*|s390x)\b/i.test(probe.userAgent);
  // Client hints first for every OS: Windows on ARM reports architecture
  // "arm" here, while its UA string still claims Win64/x64 (emulation).
  if (probe.userAgentData?.getHighEntropyValues) {
    try {
      const { architecture, bitness } = await probe.userAgentData.getHighEntropyValues([
        "architecture",
        "bitness",
      ]);
      if (bitness === "32") return null;
      if (architecture) {
        // Generic "arm" and "x86" describe a CPU family, not its bitness.
        if (!bitness && unsupportedCpu && /^(arm|x86)$/i.test(architecture)) return null;
        if (/^(arm|arm64|aarch64)$/i.test(architecture)) {
          return { arch: "arm64", confirmed: bitness === "64" || /64$/.test(architecture) };
        }
        if (/^(x86|x86_64|x64|amd64)$/i.test(architecture)) {
          return { arch: "x64", confirmed: bitness === "64" || /64$/.test(architecture) };
        }
        return null;
      }
    } catch {
      // Ignore Client Hints rejection and fall through to WebGL/UA heuristics.
    }
  }

  if (/arm64|aarch64/i.test(probe.userAgent)) {
    return { arch: "arm64", confirmed: true };
  }
  if (/x86_64|x86-64|win64|wow64|x64|amd64/i.test(probe.userAgent)) {
    return { arch: "x64", confirmed: true };
  }
  if (unsupportedCpu) return null;

  // "Intel Mac OS X" is also reported on Apple Silicon.
  if (os === "macos") {
    const renderer = probe.getWebglRenderer?.() ?? null;
    if (renderer) {
      if (/Apple (M\d|GPU)/i.test(renderer)) {
        return { arch: "arm64", confirmed: true };
      }
      if (/Intel|AMD|Radeon/i.test(renderer)) {
        return { arch: "x64", confirmed: true };
      }
    }
  }

  // Modern Macs default to Apple Silicon; standard Linux desktops default to x64.
  return { arch: os === "macos" ? "arm64" : "x64", confirmed: false };
};

export const detectPlatform = async (
  probe: PlatformProbe = browserProbe(),
): Promise<PlatformDetectionResult> => {
  const os = detectOS(probe);
  const desktop = os !== "mobile" && os !== "unknown";
  const cpu = desktop ? await detectArchitecture(probe, os) : null;
  const unsupportedMacIntel = os === "macos" && cpu?.arch === "x64";
  return {
    os,
    arch: cpu?.arch ?? "unknown",
    archConfirmed: cpu?.confirmed ?? false,
    isMobile: os === "mobile",
    build: desktop && cpu && !unsupportedMacIntel ? findBuild(os, cpu.arch) : null,
  };
};
