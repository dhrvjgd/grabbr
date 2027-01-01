import { existsSync } from "node:fs";
import { basename, dirname, extname, join, sep } from "node:path";

import type { DownloadOverrides } from "@grabbr/contracts/rpc";
import {
  DEFAULT_VAAPI_CONFIG,
  DEFAULT_VIDEOTOOLBOX_CONFIG,
  type FFmpegAPI,
  FFmpegEncoderEnum,
  FFmpegTargetEnum,
  getContainerCompatibility,
  getDefaultAudioCodecForContainer,
  getDefaultVideoCodecForContainer,
  getSelectedVideoCodec,
  isAudioCodecCompatibleWithContainer,
  isVideoCodecCompatibleWithContainer,
  validateContainerCodecPair,
} from "@grabbr/shared/ffmpeg";
import { type PreferenceKey, type Preferences, withByPaths } from "@grabbr/shared/preferences";
import { isPlaylistUrl } from "@grabbr/shared/url";
import {
  applyAudioLanguageToFormat,
  applyMultistreamsToFormat,
  AudioFormatEnum,
  type AudioPreferences,
  AudioQualityEnum,
  type BasePreferences,
  buildDownloadSectionArg,
  compileFilenamePattern,
  DEFAULT_FILENAME_TOKENS,
  FormatSortFieldEnum,
  JsRuntimesEnum,
  normalizeAudioLanguage,
  normalizeFormatSortOrder,
  normalizePlaylistItems,
  normalizeSubtitleLangs,
  normalizeVideoFormatSelector,
  PlayerClientEnum,
  QLTY_CHNG_AUDIO_FMTS,
  sanitizeCliArgsForDisplay,
  SPONSORBLOCK_CATEGORIES,
  SUB_EMBED_VIDEO_FMTS,
  THUMB_EMBED_AUDIO_FMTS,
  THUMB_EMBED_VIDEO_FMTS,
  type VideoPreferences,
} from "@grabbr/shared/ytdlp";

/**
 * Boolean flag pairs where the negative (`--no-*`) form wins when both are
 * present. Preferences can persist both forms (e.g. `embedThumbnail` and
 * `noEmbedThumbnail`); without this, resolution depended on yt-dlp's
 * last-flag-wins ordering. Only single-token boolean flags belong here —
 * value-taking flags must never be dropped by token matching.
 */
const CONFLICTING_FLAG_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["--update", "--no-update"],
  ["--abort-on-error", "--no-abort-on-error"],
  ["--ignore-errors", "--abort-on-error"],
  ["--flat-playlist", "--no-flat-playlist"],
  ["--live-from-start", "--no-live-from-start"],
  ["--mark-watched", "--no-mark-watched"],
  ["--yes-playlist", "--no-playlist"],
  ["--break-on-existing", "--no-break-on-existing"],
  ["--break-per-input", "--no-break-per-input"],
  ["--keep-fragments", "--no-keep-fragments"],
  ["--skip-unavailable-fragments", "--abort-on-unavailable-fragments"],
  ["--resize-buffer", "--no-resize-buffer"],
  ["--lazy-playlist", "--no-lazy-playlist"],
  ["--hls-use-mpegts", "--no-hls-use-mpegts"],
  ["--restrict-filenames", "--no-restrict-filenames"],
  ["--windows-filenames", "--no-windows-filenames"],
  ["--no-overwrites", "--force-overwrites"],
  ["--force-overwrites", "--no-force-overwrites"],
  ["--continue", "--no-continue"],
  ["--part", "--no-part"],
  ["--mtime", "--no-mtime"],
  ["--write-thumbnail", "--no-write-thumbnail"],
  ["--write-description", "--no-write-description"],
  ["--write-info-json", "--no-write-info-json"],
  ["--write-playlist-metafiles", "--no-write-playlist-metafiles"],
  ["--clean-info-json", "--no-clean-info-json"],
  ["--write-comments", "--no-write-comments"],
  ["--quiet", "--no-quiet"],
  ["--simulate", "--no-simulate"],
  ["--ignore-no-formats-error", "--no-ignore-no-formats-error"],
  ["--progress", "--no-progress"],
  ["--allow-dynamic-mpd", "--ignore-dynamic-mpd"],
  ["--hls-split-discontinuity", "--no-hls-split-discontinuity"],
  ["--format-sort-force", "--no-format-sort-force"],
  ["--video-multistreams", "--no-video-multistreams"],
  ["--audio-multistreams", "--no-audio-multistreams"],
  ["--prefer-free-formats", "--no-prefer-free-formats"],
  ["--check-formats", "--no-check-formats"],
  ["--write-subs", "--no-write-subs"],
  ["--write-auto-subs", "--no-write-auto-subs"],
  ["--keep-video", "--no-keep-video"],
  ["--post-overwrites", "--no-post-overwrites"],
  ["--embed-thumbnail", "--no-embed-thumbnail"],
  ["--embed-metadata", "--no-embed-metadata"],
  ["--embed-chapters", "--no-embed-chapters"],
  ["--embed-info-json", "--no-embed-info-json"],
  ["--embed-subs", "--no-embed-subs"],
  ["--split-chapters", "--no-split-chapters"],
  ["--force-keyframes-at-cuts", "--no-force-keyframes-at-cuts"],
];

export const resolveConflictingFlags = (args: ReadonlyArray<string>): string[] => {
  const present = new Set<string>();
  for (const arg of args) {
    if (arg === "--") break;
    present.add(arg);
  }
  const dropped = new Set(
    CONFLICTING_FLAG_PAIRS.filter(([, negative]) => present.has(negative)).map(
      ([positive]) => positive,
    ),
  );
  // Keep `--force-ipv6` over `--force-ipv4` when both are explicitly set.
  if (present.has("--force-ipv4") && present.has("--force-ipv6")) {
    dropped.add("--force-ipv4");
  }
  if (dropped.size === 0) return [...args];
  let afterDoubleDash = false;
  return args.filter((arg) => {
    if (arg === "--") {
      afterDoubleDash = true;
      return true;
    }
    return afterDoubleDash || !dropped.has(arg);
  });
};

const escapeYtdlpTemplate = (rawPath: string): string => rawPath.replaceAll("%", "%%");

/**
 * Applies optional per-download overrides onto a cloned copy of preferences
 * without mutating saved user defaults.
 */
export const applyDownloadOverrides = (
  preferences: Preferences,
  overrides?: DownloadOverrides,
): { readonly prefs: Preferences; readonly clipLabel?: string; readonly error?: string } => {
  if (!overrides) return { prefs: preferences };
  const updates: Array<{ key: PreferenceKey; value: unknown }> = [];
  const set = (key: PreferenceKey, value: unknown) => updates.push({ key, value });
  if (overrides.type) set("type", overrides.type);
  let clipLabel: string | undefined;

  if (overrides.videoFormat !== undefined) {
    set("video.custom.videoFormat.format", normalizeVideoFormatSelector(overrides.videoFormat));
  }
  if (overrides.mergeOutputFormat !== undefined) {
    set("video.custom.videoFormat.mergeOutputFormat", overrides.mergeOutputFormat);
  }
  if (overrides.audioFormat !== undefined) {
    set("audio.custom.postProcessing.audioFormat", overrides.audioFormat);
  }
  if (overrides.audioQuality !== undefined) {
    set("audio.custom.postProcessing.audioQuality", overrides.audioQuality);
  }
  if (overrides.audioLang !== undefined) {
    if (overrides.audioLang === null || overrides.audioLang.trim() === "") {
      set("video.custom.videoFormat.audioLang", undefined);
      set("audio.custom.audioLang", undefined);
    } else {
      const normalized = normalizeAudioLanguage(overrides.audioLang);
      if (!normalized) {
        return { prefs: preferences, error: "Invalid audio language code." };
      }
      set("video.custom.videoFormat.audioLang", normalized);
      set("audio.custom.audioLang", normalized);
    }
  }
  if (overrides.subtitleMode !== undefined) {
    if (overrides.subtitleMode === "off") {
      set("video.custom.postProcessing.embedSubs", false);
      set("video.custom.postProcessing.noEmbedSubs", true);
      set("video.custom.subtitle.writeSubs", false);
      set("video.custom.subtitle.noWriteSubs", true);
      set("video.custom.subtitle.writeAutoSubs", false);
      set("video.custom.subtitle.noWriteAutoSubs", true);
    } else if (overrides.subtitleMode === "embed") {
      set("video.custom.postProcessing.embedSubs", true);
      set("video.custom.postProcessing.noEmbedSubs", false);
      set("video.custom.subtitle.writeSubs", false);
      set("video.custom.subtitle.noWriteSubs", true);
    } else {
      const embed = overrides.subtitleMode === "embed_save";
      const wantAuto =
        overrides.writeAutoSubs ?? Boolean(preferences.video.custom.subtitle?.writeAutoSubs);
      const wantManual = overrides.writeSubs === false && wantAuto ? false : true;
      set("video.custom.postProcessing.embedSubs", embed);
      set("video.custom.postProcessing.noEmbedSubs", !embed);
      set("video.custom.subtitle.writeSubs", wantManual);
      set("video.custom.subtitle.noWriteSubs", !wantManual);
    }
  }
  if (overrides.writeAutoSubs !== undefined && overrides.subtitleMode !== "off") {
    set("video.custom.subtitle.writeAutoSubs", overrides.writeAutoSubs);
    set("video.custom.subtitle.noWriteAutoSubs", !overrides.writeAutoSubs);
  }
  if (overrides.subLangs !== undefined) {
    if (overrides.subLangs === null || overrides.subLangs.trim() === "") {
      set("video.custom.subtitle.subLangs", undefined);
    } else {
      const normalized = normalizeSubtitleLangs(overrides.subLangs);
      if (!normalized) {
        return { prefs: preferences, error: "Invalid subtitle language list." };
      }
      set("video.custom.subtitle.subLangs", normalized);
    }
  }
  if (overrides.convertSubs !== undefined) {
    set(
      "video.custom.postProcessing.convertSubs",
      overrides.convertSubs === null ? undefined : overrides.convertSubs,
    );
  }
  if (overrides.clipStart !== undefined || overrides.clipEnd !== undefined) {
    const section = buildDownloadSectionArg(overrides.clipStart, overrides.clipEnd);
    if (section.error) {
      return { prefs: preferences, error: section.error };
    }
    set("base.download.downloadSections", section.section);
    clipLabel = section.label;
  }
  if (overrides.forceKeyframesAtCuts !== undefined) {
    set("video.custom.postProcessing.forceKeyframesAtCuts", overrides.forceKeyframesAtCuts);
    set("video.custom.postProcessing.noForceKeyframesAtCuts", !overrides.forceKeyframesAtCuts);
    set("audio.custom.postProcessing.forceKeyframesAtCuts", overrides.forceKeyframesAtCuts);
    set("audio.custom.postProcessing.noForceKeyframesAtCuts", !overrides.forceKeyframesAtCuts);
  }
  if (overrides.liveFromStart !== undefined) {
    set("base.general.liveFromStart", overrides.liveFromStart);
    set("base.general.noLiveFromStart", !overrides.liveFromStart);
  }
  if (overrides.playlistFolder !== undefined) {
    set("base.filesystem.playlistFolder", overrides.playlistFolder);
  }
  if (overrides.playlistReverse !== undefined) {
    set("base.videoSelection.playlistReverse", overrides.playlistReverse);
  }
  if (overrides.filenameTokens !== undefined) {
    set("base.filesystem.filenameTokens", [...overrides.filenameTokens]);
  }
  if (overrides.filenameSeparator !== undefined) {
    set("base.filesystem.filenameSeparator", overrides.filenameSeparator);
  }
  if (overrides.embedChapters !== undefined) {
    set("video.custom.postProcessing.embedChapters", overrides.embedChapters);
    set("video.custom.postProcessing.noEmbedChapters", !overrides.embedChapters);
    set("audio.custom.postProcessing.embedChapters", overrides.embedChapters);
    set("audio.custom.postProcessing.noEmbedChapters", !overrides.embedChapters);
  }
  if (overrides.splitChapters !== undefined) {
    set("video.custom.postProcessing.splitChapters", overrides.splitChapters);
    set("video.custom.postProcessing.noSplitChapters", !overrides.splitChapters);
    set("audio.custom.postProcessing.splitChapters", overrides.splitChapters);
    set("audio.custom.postProcessing.noSplitChapters", !overrides.splitChapters);
  }
  if (overrides.removeChapters !== undefined) {
    const val = overrides.removeChapters?.trim() || undefined;
    set("video.custom.postProcessing.removeChapters", val);
    set("audio.custom.postProcessing.removeChapters", val);
  }
  if (overrides.sponsorblockMode && overrides.sponsorblockMode !== "default") {
    const { sponsorblockApi, sponsorblockChapterTitle } = preferences.base.sponsorblock ?? {};
    const config = { sponsorblockApi, sponsorblockChapterTitle };
    if (overrides.sponsorblockMode === "off") {
      set("base.sponsorblock", { noSponsorblock: true });
    } else if (overrides.sponsorblockMode === "mark_all") {
      set("base.sponsorblock", {
        ...config,
        sponsorblockMark: SPONSORBLOCK_CATEGORIES.map((c) => c.id),
      });
    } else if (overrides.sponsorblockMode === "remove_all") {
      set("base.sponsorblock", {
        ...config,
        sponsorblockRemove: SPONSORBLOCK_CATEGORIES.filter((c) => !c.markOnly).map((c) => c.id),
      });
    }
  }
  if (overrides.exactFormat !== undefined) {
    const trimmed = overrides.exactFormat?.trim();
    if (trimmed) {
      if (!/^[a-zA-Z0-9._+-]+(?:\/[a-zA-Z0-9._+-]+)*$/.test(trimmed)) {
        return { prefs: preferences, error: "Invalid format selector." };
      }
      set("video.custom.videoFormat.format", trimmed);
    }
  }
  if (overrides.audioMultistreams !== undefined) {
    set("video.custom.videoFormat.audioMultistreams", overrides.audioMultistreams);
    set("video.custom.videoFormat.noAudioMultistreams", !overrides.audioMultistreams);
  }
  if (overrides.videoMultistreams !== undefined) {
    set("video.custom.videoFormat.videoMultistreams", overrides.videoMultistreams);
    set("video.custom.videoFormat.noVideoMultistreams", !overrides.videoMultistreams);
  }

  return { prefs: withByPaths(preferences, updates), ...(clipLabel ? { clipLabel } : {}) };
};

export const buildNetworkArgs = ({
  network,
  geoRestriction,
  workarounds,
}: BasePreferences): string[] => {
  const args: string[] = [];
  if (network) {
    if (network.proxy) args.push("--proxy", network.proxy);
    if (network.socketTimeout) args.push("--socket-timeout", String(network.socketTimeout));
    if (network.sourceAddress) args.push("--source-address", network.sourceAddress);
    if (network.impersonate) args.push("--impersonate", network.impersonate);
    if (network.forceIpv4 && !network.forceIpv6) args.push("--force-ipv4");
    if (network.forceIpv6) args.push("--force-ipv6");
    if (network.enableFileUrls) args.push("--enable-file-urls");
    if (network.userAgent) args.push("--user-agent", network.userAgent);
    if (network.referer) args.push("--referer", network.referer);
  }

  if (geoRestriction) {
    if (geoRestriction.geoVerificationProxy) {
      args.push("--geo-verification-proxy", geoRestriction.geoVerificationProxy);
    }
    if (geoRestriction.xff) args.push("--xff", geoRestriction.xff);
  }

  if (workarounds?.noCheckCertificates) args.push("--no-check-certificates");
  if (workarounds?.legacyServerConnect) args.push("--legacy-server-connect");
  if (workarounds?.preferInsecure) args.push("--prefer-insecure");
  return args;
};

export const buildPlayerClientArgs = (client?: PlayerClientEnum): string[] => {
  if (!client || client === PlayerClientEnum.DEFAULT) return [];
  // A single client may expose only storyboards or blocked URLs. Prefer the
  // defaults for duplicate IDs and include any extra formats from this client.
  return ["--extractor-args", `youtube:player_client=default,${client}`];
};

export const buildBaseArgs = (
  base: BasePreferences,
  nodePath?: string,
  options?: {
    readonly homeDir?: string;
    readonly tempDir?: string;
    readonly clipLabel?: string;
    readonly archivePath?: string;
    readonly bypassArchive?: boolean;
    readonly playlistItems?: string;
  },
): string[] => {
  const args: string[] = [];

  const {
    general,
    network,
    videoSelection,
    download,
    filesystem,
    thumbnail,
    internetShortcut,
    verbosity,
    workarounds,
    sponsorblock,
    extractor,
  } = base;

  if (general.help) args.push("--help");
  if (general.version) args.push("--version");
  if (general.update) args.push("--update");
  if (general.noUpdate) args.push("--no-update");
  if (general.updateTo) args.push("--update-to", general.updateTo);
  if (general.ignoreErrors) args.push("--ignore-errors");
  if (general.noAbortOnError) args.push("--no-abort-on-error");
  if (general.abortOnError) args.push("--abort-on-error");
  if (general.listExtractors) args.push("--list-extractors");
  if (general.extractorDescriptions) args.push("--extractor-descriptions");
  if (general.useExtractors) args.push("--use-extractors", general.useExtractors);
  if (general.defaultSearch) args.push("--default-search", general.defaultSearch);
  if (general.ignoreConfig) args.push("--ignore-config");
  if (general.noConfigLocations) args.push("--no-config-locations");
  if (general.configLocations) args.push("--config-locations", general.configLocations);
  if (general.pluginDirs) args.push("--plugin-dirs", general.pluginDirs);
  if (general.noPluginDirs) args.push("--no-plugin-dirs");
  if (general.flatPlaylist) args.push("--flat-playlist");
  if (general.noFlatPlaylist) args.push("--no-flat-playlist");
  if (general.liveFromStart) args.push("--live-from-start");
  if (general.noLiveFromStart) args.push("--no-live-from-start");
  if (general.waitForVideo) args.push("--wait-for-video", general.waitForVideo);
  if (general.noWaitForVideo) args.push("--no-wait-for-video");
  if (general.markWatched) args.push("--mark-watched");
  if (general.noMarkWatched) args.push("--no-mark-watched");
  if (general.color) args.push("--color", general.color);
  if (general.compatOptions) args.push("--compat-options", general.compatOptions);
  if (general.alias) args.push("--alias", general.alias);
  if (general.presetAlias) args.push("--preset-alias", general.presetAlias);
  const jsRuntimeArg =
    general.jsRuntimes === JsRuntimesEnum.NODE && nodePath
      ? `node:${nodePath}`
      : general.jsRuntimes;
  if (!general.noJsRuntimes) args.push("--js-runtimes", jsRuntimeArg);
  if (general.noJsRuntimes) args.push("--no-js-runtimes");
  if (general.remoteComponents) args.push("--remote-components", general.remoteComponents);
  if (general.noRemoteComponents) args.push("--no-remote-components");

  args.push(...buildNetworkArgs(base));
  if (network?.listImpersonateTargets) args.push("--list-impersonate-targets");

  const items = options?.playlistItems ?? videoSelection.playlistItems;
  if (items?.trim()) {
    args.push("--playlist-items", normalizePlaylistItems(items));
    // Reverse the resulting list, including entries inside open or stepped ranges.
    if (videoSelection.playlistReverse) args.push("--playlist-reverse");
  } else if (videoSelection.playlistReverse) {
    args.push("--playlist-items", "::-1");
  }
  if (videoSelection.minFilesize) args.push("--min-filesize", videoSelection.minFilesize);
  if (videoSelection.maxFilesize) args.push("--max-filesize", videoSelection.maxFilesize);
  if (videoSelection.date) args.push("--date", videoSelection.date);
  if (videoSelection.datebefore) args.push("--datebefore", videoSelection.datebefore);
  if (videoSelection.dateafter) args.push("--dateafter", videoSelection.dateafter);
  if (videoSelection.matchFilters) args.push("--match-filters", videoSelection.matchFilters);
  if (videoSelection.noMatchFilters) args.push("--no-match-filters");
  if (videoSelection.breakMatchFilters) {
    args.push("--break-match-filters", videoSelection.breakMatchFilters);
  }
  if (videoSelection.noBreakMatchFilters) args.push("--no-break-match-filters");
  if (videoSelection.yesPlaylist) args.push("--yes-playlist");
  else if (videoSelection.noPlaylist) args.push("--no-playlist");
  if (videoSelection.ageLimit) args.push("--age-limit", String(videoSelection.ageLimit));
  const archive =
    videoSelection.downloadArchive ||
    (videoSelection.useDownloadArchive ? options?.archivePath : undefined);
  const skipArchive = videoSelection.noDownloadArchive || options?.bypassArchive;
  if (skipArchive) args.push("--no-download-archive");
  else if (archive) args.push("--download-archive", archive);
  if (videoSelection.maxDownloads) {
    args.push("--max-downloads", String(videoSelection.maxDownloads));
  }
  if (archive && !skipArchive && videoSelection.breakOnExisting) args.push("--break-on-existing");
  if (videoSelection.noBreakOnExisting) args.push("--no-break-on-existing");
  if (videoSelection.breakPerInput) args.push("--break-per-input");
  if (videoSelection.noBreakPerInput) args.push("--no-break-per-input");
  if (videoSelection.skipPlaylistAfterErrors) {
    args.push("--skip-playlist-after-errors", String(videoSelection.skipPlaylistAfterErrors));
  }

  if (download) {
    if (download.concurrentFragments) {
      args.push("--concurrent-fragments", String(download.concurrentFragments));
    }
    if (download.limitRate) args.push("--limit-rate", download.limitRate);
    if (download.throttledRate) args.push("--throttled-rate", download.throttledRate);
    if (download.retries !== undefined) args.push("--retries", String(download.retries));
    if (download.fileAccessRetries !== undefined) {
      args.push("--file-access-retries", String(download.fileAccessRetries));
    }
    if (download.fragmentRetries !== undefined) {
      args.push("--fragment-retries", String(download.fragmentRetries));
    }
    if (download.retrySleep) args.push("--retry-sleep", download.retrySleep);
    if (download.skipUnavailableFragments) args.push("--skip-unavailable-fragments");
    if (download.abortOnUnavailableFragments) args.push("--abort-on-unavailable-fragments");
    if (download.keepFragments) args.push("--keep-fragments");
    if (download.noKeepFragments) args.push("--no-keep-fragments");
    if (download.bufferSize) args.push("--buffer-size", download.bufferSize);
    if (download.resizeBuffer) args.push("--resize-buffer");
    if (download.noResizeBuffer) args.push("--no-resize-buffer");
    if (download.httpChunkSize) args.push("--http-chunk-size", download.httpChunkSize);
    if (download.playlistRandom && !videoSelection.playlistReverse) args.push("--playlist-random");
    if (download.lazyPlaylist) args.push("--lazy-playlist");
    if (download.noLazyPlaylist) args.push("--no-lazy-playlist");
    if (download.xattrSetFilesize) args.push("--xattr-set-filesize");
    if (download.hlsUseMpegts) args.push("--hls-use-mpegts");
    if (download.noHlsUseMpegts) args.push("--no-hls-use-mpegts");
    if (download.downloadSections) args.push("--download-sections", download.downloadSections);
    if (download.downloader) args.push("--downloader", download.downloader);
    if (download.downloader && download.downloaderArgs)
      args.push("--downloader-args", download.downloaderArgs);
  }

  if (filesystem.batchFile) args.push("--batch-file", filesystem.batchFile);
  if (filesystem.noBatchFile) args.push("--no-batch-file");
  const userHome = filesystem.paths?.home || filesystem.paths?.output;
  const effectiveHome = options?.homeDir || userHome || filesystem.output;
  const useTempStaging = Boolean(options?.tempDir && !filesystem.paths?.temp && effectiveHome);
  if (filesystem.paths) {
    const { paths } = filesystem;
    if (!options?.homeDir) {
      if (paths.home) args.push("--paths", `home:${paths.home}`);
      else if (paths.output) args.push("--paths", `home:${paths.output}`);
    }
    if (paths.temp) args.push("--paths", `temp:${paths.temp}`);
    if (paths.subtitles) args.push("--paths", `subtitle:${paths.subtitles}`);
    if (paths.thumbnails) args.push("--paths", `thumbnail:${paths.thumbnails}`);
    if (paths.description) args.push("--paths", `description:${paths.description}`);
    if (paths.infojson) args.push("--paths", `infojson:${paths.infojson}`);
    if (paths.annotations) args.push("--paths", `annotation:${paths.annotations}`);
    if (paths.playlist) args.push("--paths", `pl_video:${paths.playlist}`);
    if (paths.pl_description) args.push("--paths", `pl_description:${paths.pl_description}`);
    if (paths.pl_infojson) args.push("--paths", `pl_infojson:${paths.pl_infojson}`);
  }
  // A slash inside a replacement is sanitized as filename text. Keep the slash
  // literal and use "." for single videos. A prefix prevents a title of ".."
  // from escaping the output folder.
  const folder = filesystem.playlistFolder === false ? "" : "%(playlist_title&Playlist - {}|.)s/";
  const defaultOutputTemplate =
    folder +
    compileFilenamePattern(
      filesystem.filenameTokens?.length ? filesystem.filenameTokens : DEFAULT_FILENAME_TOKENS,
      filesystem.filenameSeparator,
      options?.clipLabel,
      filesystem.restrictFilenames && !filesystem.noRestrictFilenames,
    );
  if (useTempStaging) {
    if (options?.homeDir || !userHome) {
      args.push("--paths", `home:${effectiveHome}`);
    }
    args.push("--paths", `temp:${options!.tempDir}`);
    args.push("--output", defaultOutputTemplate);
  } else {
    if (options?.homeDir) {
      args.push("--paths", `home:${options.homeDir}`);
    }
    const rawOutputDir = escapeYtdlpTemplate(filesystem.output);
    const outputTemplate =
      !options?.homeDir && filesystem.output
        ? `${rawOutputDir}${/[\\/]$/.test(rawOutputDir) ? "" : sep}${defaultOutputTemplate}`
        : defaultOutputTemplate;
    args.push("--output", outputTemplate);
  }
  if (filesystem.outputNaPlaceholder) {
    args.push("--output-na-placeholder", filesystem.outputNaPlaceholder);
  }
  if (filesystem.restrictFilenames) args.push("--restrict-filenames");
  if (filesystem.noRestrictFilenames) args.push("--no-restrict-filenames");
  if (filesystem.windowsFilenames) args.push("--windows-filenames");
  if (filesystem.noWindowsFilenames) args.push("--no-windows-filenames");
  if (filesystem.trimFilenames) args.push("--trim-filenames", String(filesystem.trimFilenames));
  if (filesystem.noOverwrites) args.push("--no-overwrites");
  if (filesystem.forceOverwrites) args.push("--force-overwrites");
  if (filesystem.noForceOverwrites) args.push("--no-force-overwrites");
  if (filesystem.continue) args.push("--continue");
  if (filesystem.noContinue) args.push("--no-continue");
  if (filesystem.part) args.push("--part");
  if (filesystem.noPart) args.push("--no-part");
  if (filesystem.mtime) args.push("--mtime");
  if (filesystem.noMtime) args.push("--no-mtime");
  if (filesystem.writeDescription) args.push("--write-description");
  if (filesystem.noWriteDescription) args.push("--no-write-description");
  const saveComments = filesystem.writeComments && !filesystem.noWriteComments;
  if (saveComments || (filesystem.writeInfoJson && !filesystem.noWriteInfoJson))
    args.push("--write-info-json");
  else if (filesystem.noWriteInfoJson) args.push("--no-write-info-json");
  if (filesystem.writePlaylistMetafiles) args.push("--write-playlist-metafiles");
  if (filesystem.noWritePlaylistMetafiles) args.push("--no-write-playlist-metafiles");
  if (filesystem.cleanInfoJson) args.push("--clean-info-json");
  if (filesystem.noCleanInfoJson) args.push("--no-clean-info-json");
  if (filesystem.writeComments) args.push("--write-comments");
  if (filesystem.noWriteComments) args.push("--no-write-comments");
  if (filesystem.loadInfoJson) args.push("--load-info-json", filesystem.loadInfoJson);
  if (filesystem.cookies && !filesystem.noCookies) args.push("--cookies", filesystem.cookies);
  if (filesystem.noCookies) args.push("--no-cookies");
  if (filesystem.cookiesFromBrowser && !filesystem.noCookiesFromBrowser) {
    args.push("--cookies-from-browser", filesystem.cookiesFromBrowser);
  }
  if (filesystem.noCookiesFromBrowser) args.push("--no-cookies-from-browser");
  if (filesystem.cacheDir) args.push("--cache-dir", filesystem.cacheDir);
  if (filesystem.noCacheDir) args.push("--no-cache-dir");
  if (filesystem.rmCacheDir) args.push("--rm-cache-dir");

  if (thumbnail) {
    if (thumbnail.writeThumbnail) args.push("--write-thumbnail");
    if (thumbnail.noWriteThumbnail) args.push("--no-write-thumbnail");
    if (thumbnail.writeAllThumbnails) args.push("--write-all-thumbnails");
    if (thumbnail.listThumbnails) args.push("--list-thumbnails");
  }

  if (internetShortcut) {
    if (internetShortcut.writeLink) args.push("--write-link");
    if (internetShortcut.writeUrlLink) args.push("--write-url-link");
    if (internetShortcut.writeWeblocLink) args.push("--write-webloc-link");
    if (internetShortcut.writeDesktopLink) args.push("--write-desktop-link");
  }

  if (verbosity) {
    if (verbosity.quiet) args.push("--quiet");
    if (verbosity.noQuiet) args.push("--no-quiet");
    if (verbosity.noWarnings) args.push("--no-warnings");
    if (verbosity.simulate) args.push("--simulate");
    if (verbosity.noSimulate) args.push("--no-simulate");
    if (verbosity.ignoreNoFormatsError) args.push("--ignore-no-formats-error");
    if (verbosity.noIgnoreNoFormatsError) args.push("--no-ignore-no-formats-error");
    if (verbosity.skipDownload) args.push("--skip-download");
    if (verbosity.print) args.push("--print", verbosity.print);
    if (verbosity.printToFile) args.push("--print-to-file", verbosity.printToFile);
    if (verbosity.dumpJson) args.push("--dump-json");
    if (verbosity.dumpSingleJson) args.push("--dump-single-json");
    if (verbosity.forceWriteArchive) args.push("--force-write-archive");
    if (verbosity.newline) args.push("--newline");
    if (verbosity.noProgress) args.push("--no-progress");
    if (verbosity.progress) args.push("--progress");
    if (verbosity.consoleTitle) args.push("--console-title");
    if (verbosity.progressTemplate) args.push("--progress-template", verbosity.progressTemplate);
    if (verbosity.progressDelta !== undefined) {
      args.push("--progress-delta", String(verbosity.progressDelta));
    }
    if (verbosity.verbose) args.push("--verbose");
    if (verbosity.dumpPages) args.push("--dump-pages");
    if (verbosity.writePages) args.push("--write-pages");
    if (verbosity.printTraffic) args.push("--print-traffic");
  }

  if (workarounds) {
    if (workarounds.encoding) args.push("--encoding", workarounds.encoding);
    if (workarounds.addHeaders) {
      for (const [key, value] of Object.entries(workarounds.addHeaders)) {
        args.push("--add-headers", `${key}:${value}`);
      }
    }
    if (workarounds.bidiWorkaround) args.push("--bidi-workaround");
    if (workarounds.sleepRequests) args.push("--sleep-requests", String(workarounds.sleepRequests));
    const minimum = workarounds.sleepInterval ?? 0;
    if (minimum || workarounds.maxSleepInterval) args.push("--sleep-interval", String(minimum));
    if (workarounds.maxSleepInterval && workarounds.maxSleepInterval >= minimum) {
      args.push("--max-sleep-interval", String(workarounds.maxSleepInterval));
    }
    if (workarounds.sleepSubtitles) {
      args.push("--sleep-subtitles", String(workarounds.sleepSubtitles));
    }
  }

  if (sponsorblock) {
    if (sponsorblock.sponsorblockMark?.length) {
      args.push("--sponsorblock-mark", sponsorblock.sponsorblockMark.join(","));
    }
    if (sponsorblock.sponsorblockRemove?.length) {
      args.push("--sponsorblock-remove", sponsorblock.sponsorblockRemove.join(","));
    }
    if (sponsorblock.sponsorblockChapterTitle) {
      args.push("--sponsorblock-chapter-title", sponsorblock.sponsorblockChapterTitle);
    }
    if (sponsorblock.noSponsorblock) args.push("--no-sponsorblock");
    if (sponsorblock.sponsorblockApi) args.push("--sponsorblock-api", sponsorblock.sponsorblockApi);
  }

  if (extractor) {
    if (extractor.extractorRetries !== undefined) {
      args.push("--extractor-retries", String(extractor.extractorRetries));
    }
    if (extractor.allowDynamicMpd) args.push("--allow-dynamic-mpd");
    if (extractor.ignoreDynamicMpd) args.push("--ignore-dynamic-mpd");
    if (extractor.hlsSplitDiscontinuity) args.push("--hls-split-discontinuity");
    if (extractor.noHlsSplitDiscontinuity) args.push("--no-hls-split-discontinuity");
    if (extractor.extractorArgs) {
      for (const [key, value] of Object.entries(extractor.extractorArgs)) {
        args.push("--extractor-args", `${key}:${value}`);
      }
    }
    args.push(...buildPlayerClientArgs(extractor.playerClient));
  }

  return args;
};

export const buildAudioArgs = (audio: AudioPreferences): string[] => {
  const args: string[] = [
    "--extract-audio",
    "--format",
    applyAudioLanguageToFormat("bestaudio/best", audio.custom.audioLang),
  ];

  const { postProcessing } = audio.custom;

  args.push("--audio-format", postProcessing.audioFormat);
  // Some yt-dlp builds choose the M4A container for ALAC but leave FFmpeg
  // to choose its default AAC encoder.
  if (postProcessing.audioFormat === AudioFormatEnum.ALAC) {
    args.push("--postprocessor-args", "ExtractAudio+ffmpeg_o:-c:a alac");
  }
  args.push(
    "--audio-quality",
    QLTY_CHNG_AUDIO_FMTS.includes(postProcessing.audioFormat)
      ? postProcessing.audioQuality
      : AudioQualityEnum.ZERO,
  );

  if (
    postProcessing.embedThumbnail &&
    THUMB_EMBED_AUDIO_FMTS.includes(postProcessing.audioFormat)
  ) {
    args.push("--embed-thumbnail");
  }
  if (postProcessing.noEmbedThumbnail) args.push("--no-embed-thumbnail");
  if (postProcessing.keepVideo) args.push("--keep-video");
  if (postProcessing.noKeepVideo) args.push("--no-keep-video");
  if (postProcessing.postOverwrites) args.push("--post-overwrites");
  if (postProcessing.noPostOverwrites) args.push("--no-post-overwrites");
  if (postProcessing.embedMetadata) args.push("--embed-metadata");
  if (postProcessing.noEmbedMetadata) args.push("--no-embed-metadata");
  if (postProcessing.embedChapters) args.push("--embed-chapters");
  if (postProcessing.noEmbedChapters) args.push("--no-embed-chapters");
  if (postProcessing.embedInfoJson) args.push("--embed-info-json");
  if (postProcessing.noEmbedInfoJson) args.push("--no-embed-info-json");
  if (postProcessing.parseMetadata) args.push("--parse-metadata", postProcessing.parseMetadata);
  if (postProcessing.replaceInMetadata) {
    args.push("--replace-in-metadata", postProcessing.replaceInMetadata);
  }
  if (postProcessing.xattrs) args.push("--xattrs");
  if (postProcessing.concatPlaylist) args.push("--concat-playlist", postProcessing.concatPlaylist);
  if (postProcessing.fixup) args.push("--fixup", postProcessing.fixup);
  if (postProcessing.exec) args.push("--exec", postProcessing.exec);
  if (postProcessing.noExec) args.push("--no-exec");
  if (postProcessing.splitChapters) args.push("--split-chapters");
  if (postProcessing.noSplitChapters) args.push("--no-split-chapters");
  if (postProcessing.removeChapters) args.push("--remove-chapters", postProcessing.removeChapters);
  if (postProcessing.noRemoveChapters) args.push("--no-remove-chapters");
  if (postProcessing.forceKeyframesAtCuts) args.push("--force-keyframes-at-cuts");
  if (postProcessing.noForceKeyframesAtCuts) args.push("--no-force-keyframes-at-cuts");
  if (postProcessing.usePostprocessor) {
    args.push("--use-postprocessor", postProcessing.usePostprocessor);
  }

  return args;
};

export const buildFormatSortValue = (
  fs: VideoPreferences["custom"]["videoFormat"]["formatSort"],
): string => {
  const parts: string[] = [];

  if (fs.hasVid) parts.push("hasvid");
  if (fs.hasAud) parts.push("hasaud");
  if (fs.iePref) parts.push(`ie_pref:${fs.iePref}`);
  if (fs.lang) parts.push(/^-?\d+(\.\d+)?$/.test(fs.lang) ? `lang:${fs.lang}` : "lang");
  if (fs.quality) parts.push(`quality:${fs.quality}`);
  if (fs.source) parts.push(`source:${fs.source}`);
  if (fs.proto) parts.push(`proto:${fs.proto}`);

  const order = normalizeFormatSortOrder(fs.order);
  const vcodecEnabled = fs.vcodecEnabled ?? fs.enabled;
  const nonResTokens: Record<Exclude<FormatSortFieldEnum, "res">, string | null> = {
    [FormatSortFieldEnum.VCODEC]: vcodecEnabled ? `vcodec:${fs.vcodec}` : null,
    [FormatSortFieldEnum.ACODEC]: fs.acodec ? `acodec:${fs.acodec}` : null,
    [FormatSortFieldEnum.FPS]: fs.fps != null ? `fps:${fs.fps}` : null,
    [FormatSortFieldEnum.HDR]: fs.hdr ? `hdr:${fs.hdr}` : null,
    [FormatSortFieldEnum.SIZE]: fs.preferSmallest ? "+size,+br" : null,
  };

  for (let i = 0; i < order.length; i++) {
    const field = order[i]!;
    if (field === FormatSortFieldEnum.RES) {
      if (fs.res !== undefined) {
        parts.push(`res:${fs.res}`);
      } else {
        const hasActiveRuleAfterRes = order
          .slice(i + 1)
          .some((nextField) => nextField !== FormatSortFieldEnum.RES && nonResTokens[nextField]);
        if (hasActiveRuleAfterRes) parts.push("res");
      }
      continue;
    }

    const token = nonResTokens[field];
    if (token) parts.push(token);
  }

  if (fs.vext) parts.push(`vext:${fs.vext}`);
  if (fs.aext) parts.push(`aext:${fs.aext}`);
  if (fs.ext) parts.push(`ext:${fs.ext}`);
  if (fs.filesize) parts.push(`filesize:${fs.filesize}`);
  if (fs.fsApprox) parts.push(`fs_approx:${fs.fsApprox}`);
  if (fs.height) parts.push(`height:${fs.height}`);
  if (fs.width) parts.push(`width:${fs.width}`);
  if (fs.channels) parts.push(`channels:${fs.channels}`);
  if (fs.tbr) parts.push(`tbr:${fs.tbr}`);
  if (fs.vbr) parts.push(`vbr:${fs.vbr}`);
  if (fs.abr) parts.push(`abr:${fs.abr}`);
  if (fs.br) parts.push(`br:${fs.br}`);
  if (fs.asr) parts.push(`asr:${fs.asr}`);

  return parts.join(",");
};

const derivePresetFromQuality = (encoder: FFmpegEncoderEnum, q: number): string => {
  if (encoder === FFmpegEncoderEnum.CPU) {
    if (q <= 17) return "slow";
    if (q <= 22) return "medium";
    return "fast";
  }
  if (encoder === FFmpegEncoderEnum.NVIDIA) {
    if (q <= 17) return "p6";
    if (q <= 22) return "p5";
    return "p4";
  }
  if (encoder === FFmpegEncoderEnum.AMD) {
    if (q <= 17) return "quality";
    if (q <= 22) return "balanced";
    return "speed";
  }
  if (encoder === FFmpegEncoderEnum.INTEL) {
    if (q <= 17) return "slow";
    if (q <= 22) return "medium";
    return "fast";
  }
  return "medium";
};

const isHevcCodec = (codec: string): boolean => codec.includes("265") || codec.includes("hevc");
const isAv1Codec = (codec: string): boolean => codec.includes("av1") || codec.includes("svtav1");
const isH264Codec = (codec: string): boolean => codec.includes("264") || codec.includes("avc");

export const formatReencodeLabel = (preferences: Preferences): string => {
  const ppa = preferences.video.custom.postProcessing.postProcessorArgs;
  const encoderLabel =
    ppa.encoder === FFmpegEncoderEnum.NVIDIA
      ? "NVENC"
      : ppa.encoder === FFmpegEncoderEnum.AMD
        ? "AMF"
        : ppa.encoder === FFmpegEncoderEnum.INTEL
          ? "QSV"
          : ppa.encoder === FFmpegEncoderEnum.VIDEOTOOLBOX
            ? "VideoToolbox"
            : ppa.encoder === FFmpegEncoderEnum.VAAPI
              ? "VAAPI"
              : "CPU";
  const vcodec = getSelectedVideoCodec(ppa);
  const codecLabel = isAv1Codec(vcodec) ? "AV1" : isHevcCodec(vcodec) ? "H.265" : "H.264";
  return `Re-encoding (${codecLabel} · ${encoderLabel})`;
};

export const validateReencodeSettings = (
  preferences: Preferences,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } => {
  if (preferences.type !== "video") {
    return { ok: true };
  }
  const { videoFormat, postProcessing } = preferences.video.custom;
  const ppa = postProcessing.postProcessorArgs;
  if (!ppa.enabled) return { ok: true };
  const container =
    postProcessing.recodeVideo ?? postProcessing.remuxVideo ?? videoFormat.mergeOutputFormat;
  return validateContainerCodecPair(container, getSelectedVideoCodec(ppa), ppa.audioCodec);
};

export interface HdrFilterOptions {
  readonly inputTransfer?: string;
  readonly hasColorPrimaries?: boolean;
  readonly hasColorSpace?: boolean;
  readonly hasColorTransfer?: boolean;
}

export const buildHdrToSdrFilter = (options?: HdrFilterOptions): string => {
  const isHlg = options?.inputTransfer === "arib-std-b67";
  const npl = isHlg ? 203 : 100;
  const zscaleInParts = [`t=linear`, `npl=${npl}`];
  if (options?.hasColorPrimaries === false) zscaleInParts.push("pin=bt2020");
  if (options?.hasColorSpace === false) zscaleInParts.push("min=bt2020nc");
  if (options?.hasColorTransfer === false) {
    zscaleInParts.push(`tin=${isHlg ? "arib-std-b67" : "smpte2084"}`);
  }
  return `zscale=${zscaleInParts.join(":")},format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p`;
};

const formatProgressFileArg = (filePath: string): string => {
  const normalized = filePath.replace(/\\/g, "/");
  return /\s/.test(normalized) ? `"${normalized.replace(/"/g, '\\"')}"` : normalized;
};

const buildVideoEncoderArgs = (
  ppa: FFmpegAPI,
  options: {
    readonly containerFormat?: string;
    readonly convertHdrToSdr?: boolean;
    readonly ensure8BitSdr?: boolean;
    readonly streamTarget: `:${number}`;
  },
): string[] => {
  const isMp4OrMov = options.containerFormat === "mp4" || options.containerFormat === "mov";
  const vStream = `-c:v${options.streamTarget}`;
  const tagFlag = `-tag:v${options.streamTarget}`;
  const videoCodecArgs: string[] = [];

  switch (ppa.encoder) {
    case FFmpegEncoderEnum.CPU: {
      const { videoCodec, crf } = ppa[FFmpegEncoderEnum.CPU];
      if (isAv1Codec(videoCodec)) {
        const presetNum = crf <= 17 ? "6" : crf <= 22 ? "8" : "10";
        videoCodecArgs.push(vStream, videoCodec, "-preset", presetNum, "-crf", String(crf));
        break;
      }
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.CPU, crf);
      if (crf === 0) {
        videoCodecArgs.push(
          vStream,
          videoCodec,
          "-preset",
          preset,
          ...(isHevcCodec(videoCodec) ? ["-x265-params", "lossless=1"] : ["-crf", "0"]),
        );
      } else {
        videoCodecArgs.push(vStream, videoCodec, "-preset", preset, "-crf", String(crf));
      }
      if (
        isH264Codec(videoCodec) &&
        !options.convertHdrToSdr &&
        (options.ensure8BitSdr || crf > 0)
      ) {
        videoCodecArgs.push("-pix_fmt", "yuv420p");
      }
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push(tagFlag, "hvc1");
      break;
    }

    case FFmpegEncoderEnum.NVIDIA: {
      const { videoCodec, cq } = ppa[FFmpegEncoderEnum.NVIDIA];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.NVIDIA, cq);
      if (cq === 0 && !isAv1Codec(videoCodec)) {
        videoCodecArgs.push(vStream, videoCodec, "-preset", preset, "-tune", "lossless");
      } else {
        videoCodecArgs.push(
          vStream,
          videoCodec,
          "-preset",
          preset,
          "-rc",
          "vbr",
          "-cq",
          String(cq),
          "-b:v",
          "0",
        );
      }
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push(tagFlag, "hvc1");
      break;
    }

    case FFmpegEncoderEnum.AMD: {
      const { videoCodec, qp } = ppa[FFmpegEncoderEnum.AMD];
      const effectiveQp = qp >= 0 ? qp : 20;
      const qualityPreset = derivePresetFromQuality(FFmpegEncoderEnum.AMD, effectiveQp);
      videoCodecArgs.push(
        vStream,
        videoCodec,
        "-quality",
        qualityPreset,
        "-rc",
        "cqp",
        "-qp_i",
        String(effectiveQp),
        "-qp_p",
        String(effectiveQp),
        ...(isAv1Codec(videoCodec) ? [] : ["-qp_b", String(effectiveQp)]),
      );
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push(tagFlag, "hvc1");
      break;
    }

    case FFmpegEncoderEnum.INTEL: {
      const { videoCodec, globalQuality } = ppa[FFmpegEncoderEnum.INTEL];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.INTEL, globalQuality);
      videoCodecArgs.push(
        vStream,
        videoCodec,
        "-preset",
        preset,
        "-global_quality",
        String(globalQuality),
      );
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push(tagFlag, "hvc1");
      break;
    }

    case FFmpegEncoderEnum.VIDEOTOOLBOX: {
      const { videoCodec, quality } =
        ppa[FFmpegEncoderEnum.VIDEOTOOLBOX] ?? DEFAULT_VIDEOTOOLBOX_CONFIG;
      videoCodecArgs.push(vStream, videoCodec, "-q:v", String(quality));
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push(tagFlag, "hvc1");
      break;
    }

    case FFmpegEncoderEnum.VAAPI: {
      const { videoCodec, qp } = ppa[FFmpegEncoderEnum.VAAPI] ?? DEFAULT_VAAPI_CONFIG;
      videoCodecArgs.push(vStream, videoCodec, "-qp", String(qp));
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push(tagFlag, "hvc1");
      break;
    }
  }

  return videoCodecArgs;
};

interface ProbeStream {
  readonly index: number;
  readonly codec_type: string;
  readonly codec_name?: string;
  readonly color_transfer?: string;
  readonly color_primaries?: string;
  readonly color_space?: string;
  readonly disposition?: { readonly attached_pic?: number };
  readonly side_data_list?: readonly { readonly dv_profile?: number }[];
}

// Input indices are absolute. FFmpeg's output options are numbered separately for
// each stream type, in mapping order (including covers after the video tracks).
export const inspectConversionStreams = (json: string, container: string) => {
  const { streams } = JSON.parse(json) as { streams?: ProbeStream[] };
  if (!Array.isArray(streams) || streams.some((s) => !Number.isInteger(s.index) || s.index < 0)) {
    throw new Error("Invalid stream metadata");
  }
  const video = streams.filter((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  if (!video.length) throw new Error("Missing video stream");
  const covers = streams.filter((s) => s.codec_type === "video" && s.disposition?.attached_pic);
  const audio = streams.filter((s) => s.codec_type === "audio");
  const subtitles = streams.filter((s) => s.codec_type === "subtitle");
  return {
    videos: video.map((s) => {
      const transfer = s.color_transfer?.toLowerCase();
      const hdr = transfer === "smpte2084" || transfer === "arib-std-b67";
      return {
        index: s.index,
        transcode: !isVideoCodecCompatibleWithContainer(container, s.codec_name),
        dolbyVisionP5: s.side_data_list?.some((sd) => sd.dv_profile === 5),
        hdr: hdr
          ? {
              inputTransfer: transfer,
              hasColorPrimaries: Boolean(s.color_primaries && s.color_primaries !== "unknown"),
              hasColorSpace: Boolean(s.color_space && s.color_space !== "unknown"),
              hasColorTransfer: true,
            }
          : undefined,
      };
    }),
    covers: covers.map((s) => s.index),
    attachments: streams.filter((s) => s.codec_type === "attachment").length,
    mkvCovers:
      container === "mkv"
        ? covers.map((s) => ({
            index: s.index,
            ext: s.codec_name === "mjpeg" ? "jpg" : "png",
            codec: s.codec_name === "mjpeg" || s.codec_name === "png" ? "copy" : "png",
          }))
        : [],
    transcodeAudio: audio.flatMap((s, i) =>
      isAudioCodecCompatibleWithContainer(container, s.codec_name) ? [] : [i],
    ),
    // MP4 timed text cannot be stream-copied into Matroska.
    convertSubtitles: subtitles.flatMap((s, i) =>
      container === "mkv" && s.codec_name === "mov_text" ? [i] : [],
    ),
  };
};

type ConversionStreams = ReturnType<typeof inspectConversionStreams>;

interface ConversionOptions {
  readonly inputPath: string;
  readonly outputPath: string;
  readonly mainVideoStreamIndex?: number;
  readonly attachedPicStreamIndices?: ReadonlyArray<number>;
  readonly streams?: ConversionStreams;
  readonly progressFile?: string;
}

// Matroska stores cover art as attachments. Directly mapping attached pictures
// would turn them into ordinary one-frame video tracks.
export const buildCoverExtraction = (options: ConversionOptions) => {
  const covers = options.streams?.mkvCovers;
  if (!covers?.length) return undefined;
  const args = ["-y", "-loglevel", "error", "-i", options.inputPath];
  const paths = covers.map(({ index, ext, codec }, i) => {
    const path = `${options.outputPath}.cover-${i}.${ext}`;
    args.push(
      "-map",
      `0:${index}`,
      "-frames:v",
      "1",
      "-c:v",
      codec,
      "-f",
      "image2",
      "-update",
      "1",
      path,
    );
    return path;
  });
  return { args, paths };
};

const buildConversionArgs = (
  options: ConversionOptions,
  container: string,
  videoArgs: string[],
  audioCodec: string,
  inputArgs: string[] = [],
): string[] => {
  const compat = getContainerCompatibility(container);
  const videos = options.streams?.videos ?? [{ index: options.mainVideoStreamIndex ?? 0 }];
  const covers = ["mp4", "mov"].includes(container)
    ? (options.streams?.covers ?? options.attachedPicStreamIndices ?? [])
    : [];
  const args = [
    "-y",
    "-loglevel",
    "error",
    "-nostats",
    ...inputArgs,
    "-i",
    options.inputPath,
    ...videos.flatMap((s) => ["-map", `0:${s.index}`]),
    "-map",
    "0:a?",
    ...covers.flatMap((index) => ["-map", `0:${index}`]),
    "-map_metadata",
    "0",
    "-map_chapters",
    "0",
    ...videoArgs,
    "-c:a",
    audioCodec,
  ];
  if (audioCodec === "copy") {
    for (const i of options.streams?.transcodeAudio ?? []) {
      args.push(`-c:a:${i}`, getDefaultAudioCodecForContainer(container));
    }
  }
  if (compat.subtitleCodec) {
    args.push("-map", "0:s?", "-c:s", compat.subtitleCodec);
    for (const i of options.streams?.convertSubtitles ?? []) args.push(`-c:s:${i}`, "srt");
  }
  if (container === "mkv") {
    args.push("-map", "0:t?", "-c:t", "copy");
    buildCoverExtraction(options)?.paths.forEach((path, i) => {
      const flag = `-metadata:s:t:${(options.streams?.attachments ?? 0) + i}`;
      const ext = extname(path);
      args.push(
        "-attach",
        path,
        flag,
        `mimetype=image/${ext === ".jpg" ? "jpeg" : "png"}`,
        flag,
        `filename=cover${i || ""}${ext}`,
      );
    });
  }
  covers.forEach((_, i) => {
    const out = videos.length + i;
    args.push(`-c:v:${out}`, "copy", `-disposition:v:${out}`, "attached_pic");
  });
  if (compat.faststart) args.push("-movflags", "+faststart");
  if (options.progressFile) args.push("-progress", options.progressFile, "-stats_period", "0.5");
  args.push(options.outputPath);
  return args;
};

export const buildReencodeFfmpegArgs = (
  ppa: FFmpegAPI,
  options: ConversionOptions & {
    readonly containerFormat?: string;
    readonly convertHdrToSdr?: boolean;
    readonly hdrFilterOptions?: HdrFilterOptions;
    readonly hasAttachedPic?: boolean;
    readonly vaapiDevice?: string;
  },
): string[] => {
  const mainIdx = options.mainVideoStreamIndex ?? 0;
  const attachedPicStreamIndices =
    options.attachedPicStreamIndices ?? (options.hasAttachedPic ? [mainIdx === 0 ? 1 : 0] : []);
  const isVaapi = ppa.encoder === FFmpegEncoderEnum.VAAPI;
  const videos = options.streams?.videos ?? [
    { hdr: options.convertHdrToSdr ? (options.hdrFilterOptions ?? {}) : undefined },
  ];
  const videoArgs = videos.flatMap(({ hdr: sourceHdr }, i) => {
    const hdr = ppa.keepHdr === false || options.convertHdrToSdr ? sourceHdr : undefined;
    const filters: string[] = [];
    if (hdr) filters.push(buildHdrToSdrFilter(hdr));
    if (isVaapi)
      filters.push(sourceHdr && !hdr ? "format=p010le,hwupload" : "format=nv12,hwupload");
    const encoderArgs = buildVideoEncoderArgs(ppa, {
      containerFormat: options.containerFormat,
      convertHdrToSdr: Boolean(hdr),
      ensure8BitSdr: !hdr && ppa.keepHdr === false,
      streamTarget: `:${i}`,
    });
    return [
      ...(filters.length ? [`-filter:v:${i}`, filters.join(",")] : []),
      ...encoderArgs,
      ...(hdr
        ? [
            `-color_primaries:v:${i}`,
            "bt709",
            `-color_trc:v:${i}`,
            "bt709",
            `-colorspace:v:${i}`,
            "bt709",
            `-color_range:v:${i}`,
            "tv",
          ]
        : []),
    ];
  });
  return buildConversionArgs(
    { ...options, attachedPicStreamIndices },
    options.containerFormat ?? "mkv",
    videoArgs,
    ppa.audioCodec,
    isVaapi && options.vaapiDevice ? ["-vaapi_device", options.vaapiDevice] : [],
  );
};

export const buildPostProcessorArgs = (
  ppa: FFmpegAPI,
  targetOverride?: FFmpegTargetEnum,
  containerFormat?: string,
  progressFile?: string,
): string => {
  const compat = getContainerCompatibility(containerFormat);
  const videoCodecArgs = buildVideoEncoderArgs(ppa, {
    containerFormat,
    streamTarget: ":0",
  });
  const tokens: string[] = [`-c:a ${ppa.audioCodec}`];
  for (let i = 0; i < videoCodecArgs.length; i += 2) {
    const flag = videoCodecArgs[i]!;
    const value = videoCodecArgs[i + 1];
    tokens.push(value !== undefined ? `${flag} ${value}` : flag);
  }
  if (compat.faststart) {
    tokens.push("-movflags +faststart");
  }
  if (progressFile) {
    tokens.push(`-progress ${formatProgressFileArg(progressFile)}`, "-stats_period 0.5");
  }

  return `${targetOverride ?? ppa.target}${tokens.join(" ")}`;
};

export const buildContainerRemuxFfmpegArgs = (
  options: ConversionOptions & {
    readonly targetContainer: string;
    readonly transcodeVideo?: boolean;
    readonly transcodeAudio?: boolean;
  },
): string[] => {
  const videos = options.streams?.videos ?? [{ transcode: options.transcodeVideo }];
  const videoArgs = videos.flatMap(({ transcode }, i) => {
    const flag = `-c:v:${i}`;
    if (!transcode) return [flag, "copy"];
    const codec = getDefaultVideoCodecForContainer(options.targetContainer);
    return codec === "libvpx-vp9"
      ? [flag, codec, `-crf:v:${i}`, "30", `-b:v:${i}`, "0"]
      : [
          flag,
          codec,
          `-preset:v:${i}`,
          "medium",
          `-crf:v:${i}`,
          "20",
          `-pix_fmt:v:${i}`,
          "yuv420p",
        ];
  });
  return buildConversionArgs(
    options,
    options.targetContainer,
    videoArgs,
    options.transcodeAudio ? getDefaultAudioCodecForContainer(options.targetContainer) : "copy",
  );
};

export const buildVideoArgs = (
  video: VideoPreferences,
  options?: {
    readonly progressFile?: string;
    readonly hasExactFormat?: boolean;
    readonly deferReencode?: boolean;
  },
): string[] => {
  const args: string[] = [];

  const { videoFormat, subtitle, postProcessing } = video.custom;

  const effectiveFormat = options?.hasExactFormat
    ? videoFormat.format
    : applyMultistreamsToFormat(videoFormat.format, {
        audioLang: videoFormat.audioLang,
        audioMultistreams:
          Boolean(videoFormat.audioMultistreams) && !videoFormat.noAudioMultistreams,
        videoMultistreams:
          Boolean(videoFormat.videoMultistreams) && !videoFormat.noVideoMultistreams,
      });

  args.push("--format", effectiveFormat);
  let sortValue = buildFormatSortValue(videoFormat.formatSort);
  if (
    !sortValue &&
    !options?.hasExactFormat &&
    !videoFormat.formatSort.ext &&
    !(videoFormat.formatSort.vcodecEnabled ?? videoFormat.formatSort.enabled)
  ) {
    if (videoFormat.mergeOutputFormat === "mp4") sortValue = "ext:mp4:m4a";
    else if (videoFormat.mergeOutputFormat === "webm") sortValue = "ext:webm";
  }
  if (sortValue) {
    args.push("--format-sort", sortValue);
  }
  if (videoFormat.formatSortReset) args.push("--format-sort-reset");
  if (videoFormat.formatSortForce) args.push("--format-sort-force");
  if (videoFormat.noFormatSortForce) args.push("--no-format-sort-force");
  if (videoFormat.videoMultistreams) args.push("--video-multistreams");
  if (videoFormat.noVideoMultistreams) args.push("--no-video-multistreams");
  if (videoFormat.audioMultistreams) args.push("--audio-multistreams");
  if (videoFormat.noAudioMultistreams) args.push("--no-audio-multistreams");
  if (videoFormat.preferFreeFormats) args.push("--prefer-free-formats");
  if (videoFormat.noPreferFreeFormats) args.push("--no-prefer-free-formats");
  if (videoFormat.checkFormats) args.push("--check-formats");
  if (videoFormat.checkAllFormats) args.push("--check-all-formats");
  if (videoFormat.noCheckFormats) args.push("--no-check-formats");
  if (videoFormat.listFormats) args.push("--list-formats");
  // Allow a lossless intermediate when the selected tracks cannot be merged
  // directly into the requested container. DownloadManager converts it after move.
  const container = videoFormat.mergeOutputFormat;
  const encodingDuringMerge =
    !options?.deferReencode &&
    postProcessing.postProcessorArgs.enabled &&
    postProcessing.postProcessorArgs.keepHdr !== false;
  args.push(
    "--merge-output-format",
    container === "mkv" || encodingDuringMerge ? container : `${container}/mkv`,
  );

  const canEmbedSubs = SUB_EMBED_VIDEO_FMTS.includes(videoFormat.mergeOutputFormat);
  const willEmbedSubs = postProcessing.embedSubs && canEmbedSubs && !postProcessing.noEmbedSubs;
  const keepLooseSubs = Boolean(subtitle?.writeSubs && !subtitle.noWriteSubs);

  if (subtitle) {
    if (subtitle.writeSubs && !subtitle.noWriteSubs) {
      args.push("--write-subs");
    }
    if (subtitle.noWriteSubs) args.push("--no-write-subs");
    if (subtitle.writeAutoSubs) args.push("--write-auto-subs");
    if (subtitle.noWriteAutoSubs) args.push("--no-write-auto-subs");
    if (subtitle.listSubs) args.push("--list-subs");
    if (subtitle.subFormat) args.push("--sub-format", subtitle.subFormat);
    if (subtitle.subLangs) args.push("--sub-langs", subtitle.subLangs);
  }
  if (willEmbedSubs && !keepLooseSubs) {
    args.push("--compat-options", "no-keep-subs");
  }

  // yt-dlp can skip re-encoding a matching container. The managed download
  // path applies the user's encoder once to the final, probed streams.
  if (!options?.deferReencode) {
    if (postProcessing.remuxVideo) args.push("--remux-video", postProcessing.remuxVideo);
    if (postProcessing.recodeVideo) args.push("--recode-video", postProcessing.recodeVideo);
  }
  if (postProcessing.keepVideo) args.push("--keep-video");
  if (postProcessing.noKeepVideo) args.push("--no-keep-video");
  if (postProcessing.postOverwrites) args.push("--post-overwrites");
  if (postProcessing.noPostOverwrites) args.push("--no-post-overwrites");
  if (willEmbedSubs) args.push("--embed-subs");
  if (postProcessing.noEmbedSubs) args.push("--no-embed-subs");
  if (
    postProcessing.embedThumbnail &&
    THUMB_EMBED_VIDEO_FMTS.includes(videoFormat.mergeOutputFormat)
  ) {
    args.push("--embed-thumbnail");
  }
  if (postProcessing.noEmbedThumbnail) args.push("--no-embed-thumbnail");
  if (postProcessing.embedMetadata) args.push("--embed-metadata");
  if (postProcessing.noEmbedMetadata) args.push("--no-embed-metadata");
  if (postProcessing.embedChapters) args.push("--embed-chapters");
  if (postProcessing.noEmbedChapters) args.push("--no-embed-chapters");
  if (postProcessing.embedInfoJson) args.push("--embed-info-json");
  if (postProcessing.noEmbedInfoJson) args.push("--no-embed-info-json");
  if (postProcessing.parseMetadata) args.push("--parse-metadata", postProcessing.parseMetadata);
  if (postProcessing.replaceInMetadata) {
    args.push("--replace-in-metadata", postProcessing.replaceInMetadata);
  }
  if (postProcessing.xattrs) args.push("--xattrs");
  if (postProcessing.concatPlaylist) args.push("--concat-playlist", postProcessing.concatPlaylist);
  if (postProcessing.fixup) args.push("--fixup", postProcessing.fixup);
  if (postProcessing.exec) args.push("--exec", postProcessing.exec);
  if (postProcessing.noExec) args.push("--no-exec");
  if (postProcessing.convertSubs) args.push("--convert-subs", postProcessing.convertSubs);
  if (postProcessing.convertThumbnails && postProcessing.convertThumbnails !== "none") {
    args.push("--convert-thumbnails", postProcessing.convertThumbnails);
  }
  if (postProcessing.splitChapters) args.push("--split-chapters");
  if (postProcessing.noSplitChapters) args.push("--no-split-chapters");
  if (postProcessing.removeChapters) args.push("--remove-chapters", postProcessing.removeChapters);
  if (postProcessing.noRemoveChapters) args.push("--no-remove-chapters");
  if (postProcessing.forceKeyframesAtCuts) args.push("--force-keyframes-at-cuts");
  if (postProcessing.noForceKeyframesAtCuts) args.push("--no-force-keyframes-at-cuts");
  if (postProcessing.usePostprocessor) {
    args.push("--use-postprocessor", postProcessing.usePostprocessor);
  }

  if (encodingDuringMerge) {
    const ppa = postProcessing.postProcessorArgs;
    const outputContainer =
      postProcessing.recodeVideo ?? postProcessing.remuxVideo ?? videoFormat.mergeOutputFormat;
    if (ppa.target === FFmpegTargetEnum.FFMPEG || ppa.target === FFmpegTargetEnum.MERGER_FFMPEG) {
      if (!postProcessing.recodeVideo) {
        args.push("--recode-video", outputContainer);
      }
      args.push(
        "--postprocessor-args",
        buildPostProcessorArgs(
          ppa,
          FFmpegTargetEnum.MERGER_FFMPEG,
          outputContainer,
          options?.progressFile,
        ),
      );
      args.push(
        "--postprocessor-args",
        buildPostProcessorArgs(
          ppa,
          FFmpegTargetEnum.VIDEO_CONVERTOR_FFMPEG,
          outputContainer,
          options?.progressFile,
        ),
      );
    } else {
      args.push(
        "--postprocessor-args",
        buildPostProcessorArgs(ppa, undefined, outputContainer, options?.progressFile),
      );
    }
  }

  return args;
};

// A pending conflict can outlive the folder, naming rules and title that
// produced it. Keep the confirmed name but let the media format set the suffix.
export const computeReplacementOutputLocation = (existingFilePath: string) => {
  const stem = basename(existingFilePath, extname(existingFilePath));
  return {
    homeDir: dirname(existingFilePath),
    relativeTemplate: `${escapeYtdlpTemplate(stem)}.%(ext)s`,
  };
};

/**
 * Builds a unique yt-dlp `--output` template next to `existingFilePath`
 * (e.g. `/dir/Video.mp4` -> `/dir/Video (2).%(ext)s`) while escaping literal `%`
 * and preserving legitimate parenthesized titles like `Song (2024)`.
 */
export const computeCopyOutputLocation = (
  existingFilePath: string,
  fileExists: (candidate: string) => boolean = existsSync,
): { readonly homeDir: string; readonly relativeTemplate: string } => {
  const dir = dirname(existingFilePath);
  const ext = extname(existingFilePath);
  const rawStem = basename(existingFilePath, ext);
  const suffixMatch = /^(.*) \((\d+)\)$/.exec(rawStem);
  const isCopySuffix =
    suffixMatch !== null &&
    Number(suffixMatch[2]) >= 2 &&
    Number(suffixMatch[2]) < 100 &&
    fileExists(join(dir, `${suffixMatch[1]}${ext}`));
  const stem = isCopySuffix ? suffixMatch[1]! : rawStem;
  let n = 2;
  while (fileExists(join(dir, `${stem} (${n})${ext}`))) {
    n += 1;
  }
  const escapedStem = escapeYtdlpTemplate(`${stem} (${n})`);
  return { homeDir: dir, relativeTemplate: `${escapedStem}.%(ext)s` };
};

export const computeCopyOutputTemplate = (
  existingFilePath: string,
  fileExists: (candidate: string) => boolean = existsSync,
): string => {
  const { homeDir, relativeTemplate } = computeCopyOutputLocation(existingFilePath, fileExists);
  return join(escapeYtdlpTemplate(homeDir), relativeTemplate);
};

const replaceOutputFlag = (args: ReadonlyArray<string>, outputTemplate: string): string[] => {
  const out: string[] = [];
  let doubleDashIndex = -1;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") {
      doubleDashIndex = out.length;
      out.push(...args.slice(i));
      break;
    }
    if (arg === "-o" || arg === "--output") {
      i += 1;
      continue;
    }
    if (arg.startsWith("--output=") || (arg.startsWith("-o") && arg.length > 2)) {
      continue;
    }
    out.push(arg);
  }
  if (doubleDashIndex >= 0) {
    out.splice(doubleDashIndex, 0, "--output", outputTemplate);
  } else {
    out.push("--output", outputTemplate);
  }
  return out;
};

const stripOverwriteNegations = (args: ReadonlyArray<string>): string[] => {
  const out: string[] = [];
  let afterDoubleDash = false;
  for (const arg of args) {
    if (arg === "--") {
      afterDoubleDash = true;
      out.push(arg);
      continue;
    }
    if (afterDoubleDash) {
      out.push(arg);
      continue;
    }
    if (arg === "-w" || arg === "--no-overwrites" || arg === "--no-force-overwrites") {
      continue;
    }
    if (!arg.startsWith("--") && arg.startsWith("-") && arg.length > 2 && arg.includes("w")) {
      const stripped = arg.replaceAll("w", "");
      if (stripped !== "-") out.push(stripped);
      continue;
    }
    out.push(arg);
  }
  return out;
};

const insertBeforeDoubleDash = (
  args: ReadonlyArray<string>,
  extra: ReadonlyArray<string>,
): string[] => {
  if (extra.length === 0) return [...args];
  const idx = args.indexOf("--");
  if (idx < 0) return [...args, ...extra];
  return [...args.slice(0, idx), ...extra, ...args.slice(idx)];
};

export const buildDownloadArgs = (
  url: string,
  preferences: Preferences,
  ffmpegPath: string,
  options?: {
    readonly nodePath?: string;
    readonly overwrite?: boolean;
    readonly outputTemplate?: string;
    readonly homeDir?: string;
    readonly tempDir?: string;
    readonly playlistItems?: string;
    readonly clipLabel?: string;
    readonly progressFile?: string;
    readonly archivePath?: string;
    readonly deferReencode?: boolean;
    readonly hasExactFormat?: boolean;
  },
): string[] => {
  const defaultArgs = [
    "--print",
    'before_dl:before_dl:{"title":%(title|null)j,"filename":%(filename|null)j,"playlist":%(playlist_id,playlist|null)j,"thumbnail":%(thumbnail|null)j,"duration":%(duration|null)j,"filesize":%(filesize,filesize_approx|null)j,"playlistIndex":%(playlist_autonumber,playlist_index|null)j,"playlistCount":%(n_entries,playlist_count|null)j}',
    "--print",
    'after_move:after_move:{"path":%(filepath)j,"playlistIndex":%(playlist_index|null)j,"duration":%(duration|null)j}',
    "--ffmpeg-location",
    ffmpegPath,
    "--newline",
    "--progress",
    "--progress-template",
    "download:progress:%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.status)s",
    "--no-quiet",
  ];

  const baseArgs = buildBaseArgs(preferences.base, options?.nodePath, {
    homeDir: options?.homeDir,
    tempDir: options?.tempDir,
    clipLabel: options?.clipLabel,
    archivePath: options?.archivePath,
    bypassArchive: Boolean(options?.overwrite || options?.outputTemplate),
    playlistItems: options?.playlistItems,
  });
  const typeArgs =
    preferences.type === "audio"
      ? buildAudioArgs(preferences.audio)
      : buildVideoArgs(preferences.video, {
          progressFile: options?.progressFile,
          deferReencode: options?.deferReencode,
          hasExactFormat: options?.hasExactFormat,
        });

  const thumbFormat = preferences.video.custom.postProcessing.convertThumbnails;
  if (
    preferences.type === "audio" &&
    preferences.base.thumbnail?.writeThumbnail &&
    !preferences.base.thumbnail.noWriteThumbnail &&
    thumbFormat &&
    thumbFormat !== "none"
  ) {
    typeArgs.push("--convert-thumbnails", thumbFormat);
  }
  const combinedArgs = [...defaultArgs, ...baseArgs, ...typeArgs];
  // A playlist URL means the whole playlist, even when the
  // "no playlist" preference is on (it governs single-video links
  // that happen to carry a list parameter).
  const playlistResolved = isPlaylistUrl(url)
    ? combinedArgs.filter((arg) => arg !== "--no-playlist")
    : combinedArgs;
  const overwriteResolved = options?.overwrite
    ? insertBeforeDoubleDash(stripOverwriteNegations(playlistResolved), ["--force-overwrites"])
    : playlistResolved;
  const effectiveArgs = options?.outputTemplate
    ? replaceOutputFlag(overwriteResolved, options.outputTemplate)
    : overwriteResolved;
  return [...resolveConflictingFlags(effectiveArgs.filter((arg) => arg !== "--no-progress")), url];
};

export const formatDownloadCommandPreview = (
  url: string,
  preferences: Preferences,
  ffmpegPath: string,
  options?: {
    readonly nodePath?: string;
    readonly playlistItems?: string;
    readonly archivePath?: string;
  },
): string => {
  const args = sanitizeCliArgsForDisplay(buildDownloadArgs(url, preferences, ffmpegPath, options));
  const quoted = args.map((token) =>
    /[\s"'\\]/.test(token) ? `"${token.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : token,
  );
  return `yt-dlp ${quoted.join(" ")}`;
};
