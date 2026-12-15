import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { RESOURCES_FOLDER } from "electrobun/main/paths";

const retainedWindowsIcons: unknown[] = [];

export const resolveWindowsIconPath = (): string | null => {
  const candidates = [
    resolve(RESOURCES_FOLDER, "app.ico"),
    resolve(dirname(process.execPath), "..", "Resources", "app.ico"),
    resolve(process.cwd(), "..", "Resources", "app.ico"),
    resolve(import.meta.dir, "../../assets/icon.ico"),
    resolve(process.cwd(), "assets", "icon.ico"),
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
};

/**
 * Sets the Win32 class and window icons (`ICON_BIG` / `ICON_SMALL`) on an
 * Electrobun `BrowserWindow` handle so taskbar and title-bar logos render on Windows.
 */
export const applyWindowsWindowIcon = async (windowPtr: unknown): Promise<void> => {
  if (process.platform !== "win32" || !windowPtr) return;
  const iconPath = resolveWindowsIconPath();
  if (!iconPath) return;

  try {
    const { dlopen, FFIType, ptr } = await import("bun:ffi");
    const user32 = dlopen("user32.dll", {
      GetSystemMetrics: {
        args: [FFIType.i32],
        returns: FFIType.i32,
      },
      LoadImageW: {
        args: [FFIType.ptr, FFIType.ptr, FFIType.u32, FFIType.i32, FFIType.i32, FFIType.u32],
        returns: FFIType.ptr,
      },
      SendMessageTimeoutW: {
        args: [
          FFIType.ptr,
          FFIType.u32,
          FFIType.u64,
          FFIType.ptr,
          FFIType.u32,
          FFIType.u32,
          FFIType.ptr,
        ],
        returns: FFIType.ptr,
      },
      SetClassLongPtrW: {
        args: [FFIType.ptr, FFIType.i32, FFIType.ptr],
        returns: FFIType.ptr,
      },
    });

    const IMAGE_ICON = 1;
    const LR_LOADFROMFILE = 0x0010;
    const WM_SETICON = 0x0080;
    const ICON_SMALL = 0;
    const ICON_BIG = 1;
    const SMTO_ABORTIFHUNG = 0x0002;
    const GCLP_HICON = -14;
    const GCLP_HICONSM = -34;

    const pathBuf = Buffer.from(`${iconPath}\0`, "utf16le");
    const pathPtr = ptr(pathBuf);
    const hwnd = windowPtr as Parameters<typeof user32.symbols.SendMessageTimeoutW>[0];
    const resultBuf = new BigUint64Array(1);
    const resultPtr = ptr(resultBuf);

    const targets = [
      {
        iconType: ICON_BIG,
        classIndex: GCLP_HICON,
        width: user32.symbols.GetSystemMetrics(11) || 32,
        height: user32.symbols.GetSystemMetrics(12) || 32,
      },
      {
        iconType: ICON_SMALL,
        classIndex: GCLP_HICONSM,
        width: user32.symbols.GetSystemMetrics(49) || 16,
        height: user32.symbols.GetSystemMetrics(50) || 16,
      },
    ] as const;

    for (const target of targets) {
      const hIcon = user32.symbols.LoadImageW(
        null,
        pathPtr,
        IMAGE_ICON,
        target.width,
        target.height,
        LR_LOADFROMFILE,
      );
      if (!hIcon) continue;

      retainedWindowsIcons.push(hIcon);
      user32.symbols.SetClassLongPtrW(hwnd, target.classIndex, hIcon);
      user32.symbols.SendMessageTimeoutW(
        hwnd,
        WM_SETICON,
        target.iconType,
        hIcon,
        SMTO_ABORTIFHUNG,
        1000,
        resultPtr,
      );
    }
  } catch {
    // Ignore if user32 FFI is unavailable in a restricted environment.
  }
};
