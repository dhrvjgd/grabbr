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

const isMobileDevice = (probe: PlatformProbe): boolean => {
  if (probe.userAgentData && typeof probe.userAgentData.mobile === "boolean") {
    if (probe.userAgentData.mobile) return true;
  }

  // iPadOS 13+ reports "Macintosh" in UA but has multi-touch capability.
  if (/Macintosh/i.test(probe.userAgent) && probe.maxTouchPoints > 1) {
    return true;
  }

  return /Android|iPhone|iPod|iPad|Mobile|IEMobile|BlackBerry|Opera Mini/i.test(probe.userAgent);
};

const detectArchitecture = async (
  probe: PlatformProbe,
  os: PlatformOS,
): Promise<{ readonly arch: PlatformArch; readonly confirmed: boolean }> => {
  // Client hints first for every OS: Windows on ARM reports architecture
  // "arm" here, while its UA string still claims Win64/x64 (emulation).
  if (probe.userAgentData?.getHighEntropyValues) {
    try {
      const { architecture } = await probe.userAgentData.getHighEntropyValues(["architecture"]);
      if (architecture) {
        const normalized = architecture.toLowerCase();
        if (normalized.includes("arm")) {
          return { arch: "arm64", confirmed: true };
        }
        if (normalized.includes("x86") || normalized.includes("amd64")) {
          return { arch: "x64", confirmed: true };
        }
      }
    } catch {
      // Ignore Client Hints rejection and fall through to WebGL/UA heuristics.
    }
  }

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

  if (/arm64|aarch64|armv[6789]/i.test(probe.userAgent)) {
    return { arch: "arm64", confirmed: true };
  }

  if (/x86_64|x86-64|win64|wow64|x64|amd64/i.test(probe.userAgent)) {
    return { arch: "x64", confirmed: true };
  }

  // Modern Macs default to Apple Silicon; standard Linux desktops default to x64.
  return { arch: os === "macos" ? "arm64" : "x64", confirmed: false };
};

export const detectPlatform = async (
  probe: PlatformProbe = browserProbe(),
): Promise<PlatformDetectionResult> => {
  if (isMobileDevice(probe)) {
    return {
      os: "mobile",
      arch: "unknown",
      archConfirmed: false,
      isMobile: true,
      build: null,
    };
  }

  const hintPlatform = probe.userAgentData?.platform?.toLowerCase() ?? "";
  let os: PlatformOS | null = null;

  if (hintPlatform.includes("mac") || /Macintosh|Mac OS X/i.test(probe.userAgent)) {
    os = "macos";
  } else if (hintPlatform.includes("win") || /Windows/i.test(probe.userAgent)) {
    os = "windows";
  } else if (hintPlatform.includes("linux") || /Linux|X11/i.test(probe.userAgent)) {
    os = "linux";
  }

  if (!os) {
    return {
      os: "unknown",
      arch: "unknown",
      archConfirmed: false,
      isMobile: false,
      build: null,
    };
  }

  const { arch, confirmed } = await detectArchitecture(probe, os);
  return {
    os,
    arch,
    archConfirmed: confirmed,
    isMobile: false,
    build: findBuild(os, arch),
  };
};
