import type { ElectrobunConfig } from "electrobun";

import pkg from "./package.json";

const isDev = Bun.env["ELECTROBUN_BUILD_ENV"] === "dev";

export default {
  app: {
    name: "Grabbr",
    description: "Multimedia Downloader",
    identifier: "grabbr",
    version: pkg.version,
  },
  runtime: {
    exitOnLastWindowClosed: true,
  },
  build: {
    mainProcess: "bun",
    bun: {
      entrypoint: "src/index.ts",
      minify: !isDev,
    },
    // Media binaries (ffmpeg/ffprobe/yt-dlp) are intentionally not bundled;
    // the first-run setup dialog downloads them into the user data folder.
    copy: {
      dist: "views/main",
    },
    watchIgnore: ["dist/**"],
    mac: {
      defaultRenderer: "native",
      bundleCEF: false,
      icons: "assets/icon.iconset",
      entitlements: {
        "com.apple.security.cs.allow-jit": true,
        "com.apple.security.cs.allow-unsigned-executable-memory": true,
        "com.apple.security.cs.allow-dyld-environment-variables": true,
        "com.apple.security.cs.disable-library-validation": true,
      },
    },
    linux: {
      defaultRenderer: "native",
      bundleCEF: false,
      icon: "assets/icon.iconset/icon_256x256.png",
    },
    win: {
      defaultRenderer: "native",
      bundleCEF: false,
      icon: "assets/icon.ico",
    },
  },
  release: {
    baseUrl: "https://github.com/dhrvjgd/grabbr/releases/latest/download/",
    generatePatch: true,
  },
  scripts: {
    postBuild: "scripts/post-build.ts",
  },
} satisfies ElectrobunConfig;
