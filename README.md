# Grabbr

> Desktop YouTube and Instagram downloader built on `yt-dlp` and `FFmpeg`.

## Features

- Audio and video download queues (up to 3 concurrent) with progress, speed, ETA, thumbnails, retry, cancel, and pause/resume on Linux and macOS
- Audio presets (`Best` or `Custom`) for `FLAC`, `ALAC`, `WAV`, `OPUS`, `M4A`, `MP3`, and `VORBIS`, bitrate quality selection, and thumbnail/chapter/metadata embedding
- Video presets (`Best` or `Custom`) from `144p` to `8K` in `MP4` or `MKV`, plus thumbnail/chapter/metadata embedding
- Stream sorting by video codec (`AV1` / `VP9.2` / `VP9` / `H265` / `H264`), audio codec (`Opus` / `AAC` / `FLAC` / `MP3`), dynamic range (`SDR` / `HDR10` / `HDR10+` / `Dolby Vision`), max FPS, smaller file size, and custom priority order, plus optional post-download FFmpeg re-encoding (`CPU`, `NVIDIA`, `AMD`, `Intel`) with GPU detection, codec, preset, and quality controls
- YouTube `player_client` selection, session-only `cookies.txt` (kept in memory for the current run, never saved to SQLite), and an override mode for full custom `yt-dlp` CLI arguments
- Light, dark, and system themes, ask-each-time or fixed output directory, preference reset, in-app `yt-dlp` updates, and Electrobun auto-updates
- First-run setup dialog that downloads and verifies `FFmpeg` (`ffprobe`) and `yt-dlp` with live progress

## Tech Stack

| Layer              | Technology                                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop shell      | [Electrobun](https://github.com/blackboardsh/electrobun) + Hutch                                                                                     |
| Backend            | [Effect](https://effect.website/), `bun:sqlite`, [TypeScript (`tsrs`)](https://github.com/nicolo-ribaudo/tsrs)                                       |
| Frontend           | [Svelte 5](https://svelte.dev/), [Vite](https://vite.dev/), [shadcn-svelte](https://shadcn-svelte.com/), [Tailwind CSS v4](https://tailwindcss.com/) |
| Runtime & monorepo | [Bun](https://bun.sh/), [Turborepo](https://turbo.build/)                                                                                            |
| Media tools        | [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org/)                                                                            |

## Project Structure

```text
grabbr/
├── apps/
│   ├── desktop/      # Electrobun main process, Effect services, RPC handlers, build scripts, tests
│   ├── ui/           # Svelte 5 desktop UI
│   └── web/          # SvelteKit web app
├── packages/
│   ├── config/       # Shared TypeScript config
│   ├── contracts/    # RPC schemas
│   └── shared/       # Preferences schema, URL validation, FFmpeg & yt-dlp enums
├── bunfig.toml
├── turbo.json
└── package.json
```

## Prerequisites

- [Bun](https://bun.sh/) `1.4.6+`
- [Hutch CLI](https://hutch.blackboard.sh/) (`curl -fsSL https://hutch.blackboard.sh/hutch/install.sh | sh` on Linux/macOS, or the PowerShell installer on Windows)

## Getting Started

```bash
# Install dependencies
bun install

# Prepare the Electrobun devkit
cd apps/desktop && hutch electrobun prepare && cd ../..

# Start desktop + UI in dev mode (UI runs on http://localhost:5173)
bun run dev
```

## Available Scripts

| Command                          | Description                                                  |
| -------------------------------- | ------------------------------------------------------------ |
| `bun run dev`                    | Start desktop and UI dev servers                             |
| `bun run dev:web`                | Start the web app dev server                                 |
| `bun run build`                  | Build workspace apps                                         |
| `bun run build --filter=desktop` | Build UI and package the desktop app (`stable`)              |
| `bun run check-types`            | Typecheck workspace packages                                 |
| `bun run test`                   | Run unit tests (`@grabbr/shared` and `desktop`)              |
| `bun fmt`                        | Format workspace files                                       |
| `bun run clean`                  | Remove build outputs, `.turbo`, lockfile, and `node_modules` |

## Releases

Pushing a version tag matching `v*.*.*` triggers [release.yml](.github/workflows/release.yml) to typecheck, run tests on Linux and macOS, build artifacts for `ubuntu-latest`, `ubuntu-24.04-arm`, `macos-26`, `macos-26-intel`, and `windows-latest`, and upload them to a draft GitHub Release.
