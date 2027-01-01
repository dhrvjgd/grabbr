# Grabbr

Desktop media downloader built on Electron, `yt-dlp`, and `FFmpeg`.

## Features

- Audio and video queues run up to 3 concurrent downloads. Each card shows progress, speed, ETA, and a thumbnail, with pause, resume, retry, cancel, and taskbar progress sync. Linux and macOS pause with `SIGSTOP`; Windows resumes from the `.part` file.
- Drag or paste any supported URL into the window, including multi-line batches. Filter the queue (`All`, `Active`, `Done`, `Failed`), search items once four or more are listed, retry or clear failed items in bulk, and right-click cards for Open File, Show in Folder, Copy File Path, Copy URL, Copy Error, Retry, and Dismiss or Remove.
- Open **Download options** beside the URL to preview a link. Choose a format, language, subtitle mode, time range or filename for that download. Saved defaults stay intact. On supported live streams, you can start from the beginning.
- Playlist links download the whole list by default. Load more entries, select individual items, or enter a range such as `1-5, 8, 12-`. A video link with a `list` parameter still downloads just that video.
- In **General → Playlists**, choose subfolders, reverse or shuffle the order, limit the number of downloads, and filter by date or file size. **Skip already downloaded** remembers media IDs across sessions. Resetting the archive clears those IDs and leaves your files alone.
- In **General → File Naming**, arrange the playlist number, title, channel, upload date, resolution and video ID. Preview the result and select a separator.
- **Chapters** can embed markers, split a file by chapter, or remove chapters by name or pattern. **Save Extras** can save a thumbnail, description, metadata JSON with optional comments, and a shortcut to the source.
- **Video → SponsorBlock** lets you mark or remove categories such as sponsors, intros and outros on YouTube. Highlights and chapter markers can only be marked. Categories default to off.
- Audio defaults to best-quality `MP3` with thumbnail, chapter, and metadata embedding, and supports `FLAC`, `ALAC`, `WAV`, `OPUS`, `M4A`, `MP3`, and `VORBIS` with bitrate selection.
- Video defaults to best quality in `MP4` with thumbnail, chapter, subtitle, and metadata embedding, and supports resolutions from `144p` to `8K` in `MP4`, `MKV`, or `WEBM`.
- Pick exact video and audio streams from the source or keep multiple tracks. If the requested video container differs from the downloaded file, Grabbr uses FFmpeg to copy compatible streams and convert incompatible ones.
- Stream sorting handles video codec (`AV1`, `VP9.2`, `VP9`, `H265`, `H264`), audio codec (`Opus`, `AAC`, `FLAC`, `MP3`), dynamic range (`SDR`, `HDR10`, `HDR10+`, `Dolby Vision`), max FPS, smaller file size, and custom priority order.
- Re-encoding in Video settings shows live conversion progress. Choose an encoder (`CPU`, `NVIDIA`, `AMD`, `Intel`, `Apple` VideoToolbox, or `VAAPI`), video codec (including `AV1` where supported), audio codec, and quality tier. `Keep HDR` preserves HDR when present; turning it off tone-maps HDR to SDR using `zscale` while leaving SDR video unchanged.
- **Advanced** includes player clients, network settings, request delays, speed limits, parallel fragments, retries, external downloaders, browser profiles and session-only `cookies.txt` files. Command preview is available in development builds.
- For a single file, choose `Skip`, `Keep Both`, or `Replace` when the destination exists. Grabbr remembers the conflict and uses the folder shown in the prompt even if you restart the app or change your default folder.
- If a playlist conversion would overwrite a file, Grabbr keeps the existing file and continues with the remaining entries. Enable **Advanced → Keep intermediate video files** to also save the downloaded source.
- Restarting the app restores the queue and marks interrupted downloads as failed. Retry starts a new attempt. Grabbr clears temporary files from the previous session.
- Grabbr checks connectivity before starting downloads and shows online/offline notifications without hard-blocking local or proxy-routed URLs.
- Common `yt-dlp` errors include plain-language explanations and suggested fixes.
- General settings cover light, dark, and system themes, ask-each-time or fixed output folders, download history limits, and preference reset with confirmation.
- First-run setup downloads and verifies `FFmpeg`, `ffprobe`, and `yt-dlp` with live progress into the folder shared with PostKit (`~/.local/bin` on Linux and macOS, or `%LOCALAPPDATA%\ffmpeg\bin` on Windows), or lets you pick another folder or existing `FFmpeg` binary.
- Choose the Stable or Nightly channel for `yt-dlp` in **General**. Grabbr checks for `yt-dlp` updates 5 seconds after launch and every 24 hours when idle. Updates settings also check for app updates and show whether the installed `FFmpeg` build supports `zscale` HDR tone mapping. Grabbr locks new downloads during binary updates and locks updates while downloads run.

## Tech stack

| Layer         | Technology                                                                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop shell | [Electron](https://www.electronjs.org/) + `electron-vite` + `electron-builder` + `electron-updater`                                                  |
| Main process  | [Effect](https://effect.website/), `node:sqlite`, `node:child_process`                                                                               |
| Renderer      | [Svelte 5](https://svelte.dev/), [Vite](https://vite.dev/), [shadcn-svelte](https://shadcn-svelte.com/), [Tailwind CSS v4](https://tailwindcss.com/) |
| Tooling       | [Bun](https://bun.sh/) (`install`, `check`, `lint`, `test`, `fmt`), [`tsrs`](https://github.com/oxc-project/tsrs)                                    |
| Media tools   | [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org/)                                                                            |

## Project structure

```text
grabbr/
├── apps/
│   ├── desktop/      # Electron main, preload, Svelte 5 renderer, build config, tests
│   └── web/          # SvelteKit website
├── packaging/
│   └── aur/          # grabbr-bin PKGBUILD for Arch Linux
├── packages/
│   ├── config/       # Shared TypeScript config
│   ├── contracts/    # IPC channel definitions and payload schemas
│   └── shared/       # Binary version checks, preferences schema, URL validation, FFmpeg & yt-dlp enums
├── bunfig.toml
└── package.json
```

## Prerequisites

- [Bun](https://bun.sh/) `1.5.0+`

## Getting started

```bash
bun install
bun run dev
```

## Scripts

| Command               | Description                                          |
| --------------------- | ---------------------------------------------------- |
| `bun run dev`         | Start the Electron desktop app in dev mode           |
| `bun run dev:web`     | Start the web app dev server                         |
| `bun run build`       | Typecheck and build the Electron desktop app         |
| `bun run build:web`   | Build the web app                                    |
| `bun run check-types` | Typecheck workspace packages                         |
| `bun run lint`        | Lint `.ts` and `.js` files with `bun lint`           |
| `bun run test`        | Run tests across shared, desktop, renderer, and web  |
| `bun fmt`             | Format workspace files                               |
| `bun run clean`       | Remove build outputs, `bun.lock`, and `node_modules` |

Run `build:unpack`, `build:linux`, `build:mac`, or `build:win` from `apps/desktop` to package the app. On Arch Linux, the Debian packaging tool needs `libcrypt.so.1` from `libxcrypt-compat`.

## Releases

Pull requests and manual runs trigger [ci.yml](.github/workflows/ci.yml). A push to `main` alone does not repeat the matrix. Lint, web and shared package type checks, and the web build run once on `ubuntu-latest`. Desktop packaging typechecks the app on each of the four targets (Linux x64, Linux arm64, macOS arm64, and Windows x64). Linux and macOS run the full test suite, and Windows runs the cross-platform subset. CI keeps installers for seven days.

Pushing a tag matching `v*.*.*` triggers [release.yml](.github/workflows/release.yml). It runs typechecks, lint, tests, and platform builds, then merges and verifies update manifests (including SHA-512 digests, expected tag version, blockmaps, Linux `.deb` packages, and a generated `SHA256SUMS.txt`) before creating a draft GitHub Release with generated release notes.

Grabbr does not code-sign or notarize release artifacts, so macOS Gatekeeper and Windows SmartScreen warn on first launch. The website deploys through Cloudflare on pushes to `main`, or manually via `bunx wrangler deploy` from `apps/web`.

Setup fetches macOS `FFmpeg` and `ffprobe` from `evermeet.cx`, which publishes x86_64 builds with no checksum manifest. Apple Silicon Macs need Rosetta 2 to run those binaries unless you point Settings to a native arm64 `FFmpeg` install. All other downloads must pass SHA-256 verification before installation.

## License

Grabbr is released under the terms in [LICENSE](LICENSE).

## Disclaimer

Grabbr is not affiliated with, endorsed by, or sponsored by YouTube, Google LLC, Instagram, Meta Platforms, Inc., or any other supported site. All product names and trademarks belong to their respective owners. You are responsible for complying with applicable laws and the terms of service of the sites you access.
