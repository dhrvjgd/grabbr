import { existsSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";

import { type FFmpegAPI, FFmpegEncoderEnum, FFmpegTargetEnum } from "@grabbr/shared/ffmpeg";
import type { Preferences } from "@grabbr/shared/preferences";
import { isPlaylistUrl } from "@grabbr/shared/url";
import {
  AudioFormatEnum,
  type AudioPreferences,
  AudioQualityEnum,
  type BasePreferences,
  FormatSortFieldEnum,
  hasCliFlag,
  hasCustomOutputFlag,
  JsRuntimesEnum,
  normalizeFormatSortOrder,
  normalizeVideoFormatSelector,
  parseCustomYtDlpArgs,
  QLTY_CHNG_AUDIO_FMTS,
  stripJsRuntimeFlags,
  SUB_EMBED_VIDEO_FMTS,
  THUMB_EMBED_AUDIO_FMTS,
  THUMB_EMBED_VIDEO_FMTS,
  VideoMergeOutputFormatEnum,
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
  ["--flat-playlist", "--no-flat-playlist"],
  ["--live-from-start", "--no-live-from-start"],
  ["--mark-watched", "--no-mark-watched"],
  ["--yes-playlist", "--no-playlist"],
  ["--break-on-existing", "--no-break-on-existing"],
  ["--break-per-input", "--no-break-per-input"],
  ["--keep-fragments", "--no-keep-fragments"],
  ["--resize-buffer", "--no-resize-buffer"],
  ["--lazy-playlist", "--no-lazy-playlist"],
  ["--hls-use-mpegts", "--no-hls-use-mpegts"],
  ["--restrict-filenames", "--no-restrict-filenames"],
  ["--windows-filenames", "--no-windows-filenames"],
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
  const present = new Set(args);
  const dropped = new Set(
    CONFLICTING_FLAG_PAIRS.filter(([, negative]) => present.has(negative)).map(
      ([positive]) => positive,
    ),
  );
  return dropped.size === 0 ? [...args] : args.filter((arg) => !dropped.has(arg));
};

export const buildBaseArgs = (base: BasePreferences, nodePath?: string): string[] => {
  const args: string[] = [];

  const {
    general,
    network,
    geoRestriction,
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

  if (network) {
    if (network.proxy) args.push("--proxy", network.proxy);
    if (network.socketTimeout) args.push("--socket-timeout", String(network.socketTimeout));
    if (network.sourceAddress) args.push("--source-address", network.sourceAddress);
    if (network.impersonate) args.push("--impersonate", network.impersonate);
    if (network.listImpersonateTargets) args.push("--list-impersonate-targets");
    if (network.forceIpv4) args.push("--force-ipv4");
    if (network.forceIpv6) args.push("--force-ipv6");
    if (network.enableFileUrls) args.push("--enable-file-urls");
  }

  if (geoRestriction) {
    if (geoRestriction.geoVerificationProxy) {
      args.push("--geo-verification-proxy", geoRestriction.geoVerificationProxy);
    }
    if (geoRestriction.xff) args.push("--xff", geoRestriction.xff);
  }

  if (videoSelection.playlistItems) args.push("--playlist-items", videoSelection.playlistItems);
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
  if (videoSelection.noPlaylist) args.push("--no-playlist");
  if (videoSelection.yesPlaylist) args.push("--yes-playlist");
  if (videoSelection.ageLimit) args.push("--age-limit", String(videoSelection.ageLimit));
  if (videoSelection.downloadArchive) {
    args.push("--download-archive", videoSelection.downloadArchive);
  }
  if (videoSelection.noDownloadArchive) args.push("--no-download-archive");
  if (videoSelection.maxDownloads) {
    args.push("--max-downloads", String(videoSelection.maxDownloads));
  }
  if (videoSelection.breakOnExisting) args.push("--break-on-existing");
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
    if (download.playlistRandom) args.push("--playlist-random");
    if (download.lazyPlaylist) args.push("--lazy-playlist");
    if (download.noLazyPlaylist) args.push("--no-lazy-playlist");
    if (download.xattrSetFilesize) args.push("--xattr-set-filesize");
    if (download.hlsUseMpegts) args.push("--hls-use-mpegts");
    if (download.noHlsUseMpegts) args.push("--no-hls-use-mpegts");
    if (download.downloadSections) args.push("--download-sections", download.downloadSections);
    if (download.downloader) args.push("--downloader", download.downloader);
    if (download.downloaderArgs) args.push("--downloader-args", download.downloaderArgs);
  }

  if (filesystem.batchFile) args.push("--batch-file", filesystem.batchFile);
  if (filesystem.noBatchFile) args.push("--no-batch-file");
  if (filesystem.paths) {
    const { paths } = filesystem;
    if (paths.home) args.push("--paths", `home:${paths.home}`);
    else if (paths.output) args.push("--paths", `home:${paths.output}`);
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
  const outputTemplate = filesystem.output
    ? join(filesystem.output, "%(title)s.%(ext)s")
    : "%(title)s.%(ext)s";
  args.push("--output", outputTemplate);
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
  if (filesystem.writeInfoJson) args.push("--write-info-json");
  if (filesystem.noWriteInfoJson) args.push("--no-write-info-json");
  if (filesystem.writePlaylistMetafiles) args.push("--write-playlist-metafiles");
  if (filesystem.noWritePlaylistMetafiles) args.push("--no-write-playlist-metafiles");
  if (filesystem.cleanInfoJson) args.push("--clean-info-json");
  if (filesystem.noCleanInfoJson) args.push("--no-clean-info-json");
  if (filesystem.writeComments) args.push("--write-comments");
  if (filesystem.noWriteComments) args.push("--no-write-comments");
  if (filesystem.loadInfoJson) args.push("--load-info-json", filesystem.loadInfoJson);
  if (filesystem.cookies) args.push("--cookies", filesystem.cookies);
  if (filesystem.noCookies) args.push("--no-cookies");
  if (filesystem.cookiesFromBrowser) {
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
    if (workarounds.legacyServerConnect) args.push("--legacy-server-connect");
    if (workarounds.noCheckCertificates) args.push("--no-check-certificates");
    if (workarounds.preferInsecure) args.push("--prefer-insecure");
    if (workarounds.addHeaders) {
      for (const [key, value] of Object.entries(workarounds.addHeaders)) {
        args.push("--add-headers", `${key}:${value}`);
      }
    }
    if (workarounds.bidiWorkaround) args.push("--bidi-workaround");
    if (workarounds.sleepRequests) args.push("--sleep-requests", String(workarounds.sleepRequests));
    if (workarounds.sleepInterval) args.push("--sleep-interval", String(workarounds.sleepInterval));
    if (workarounds.maxSleepInterval) {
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
    if (extractor.playerClient && extractor.playerClient !== "default") {
      args.push("--extractor-args", `youtube:player_client=${extractor.playerClient}`);
    }
  }

  return args;
};

export const buildAudioArgs = (audio: AudioPreferences): string[] => {
  const args: string[] = ["--extract-audio"];

  if (audio.preset === "best") {
    args.push(
      "--format",
      "bestaudio/best",
      "--audio-quality",
      "0",
      "--audio-format",
      AudioFormatEnum.MP3,
      "--embed-thumbnail",
      "--embed-metadata",
      "--embed-chapters",
    );
    return args;
  }

  const { postProcessing } = audio.custom;

  args.push("--audio-format", postProcessing.audioFormat);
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
  // Intel QSV
  if (q <= 17) return "slow";
  if (q <= 22) return "medium";
  return "fast";
};

const isHevcCodec = (codec: string): boolean => codec.includes("265") || codec.includes("hevc");

export const formatReencodeLabel = (preferences: Preferences): string => {
  const ppa = preferences.video.custom.postProcessing.postProcessorArgs;
  const encoderLabel =
    ppa.encoder === FFmpegEncoderEnum.NVIDIA
      ? "NVENC"
      : ppa.encoder === FFmpegEncoderEnum.AMD
        ? "AMF"
        : ppa.encoder === FFmpegEncoderEnum.INTEL
          ? "QSV"
          : "CPU";
  const vcodec = ppa[ppa.encoder].videoCodec;
  const codecLabel = isHevcCodec(vcodec) ? "H.265" : "H.264";
  return `Re-encoding (${codecLabel} · ${encoderLabel})`;
};

const formatProgressFileArg = (filePath: string): string => {
  const normalized = filePath.replace(/\\/g, "/");
  return /\s/.test(normalized) ? `"${normalized.replace(/"/g, '\\"')}"` : normalized;
};

const HDR_TO_SDR_FILTER =
  "zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p";

export const buildReencodeFfmpegArgs = (
  ppa: FFmpegAPI,
  options: {
    readonly inputPath: string;
    readonly outputPath: string;
    readonly containerFormat?: string;
    readonly convertHdrToSdr?: boolean;
    readonly hasAttachedPic?: boolean;
    readonly progressFile?: string;
  },
): string[] => {
  const isMp4OrMov = options.containerFormat === "mp4" || options.containerFormat === "mov";
  const videoCodecArgs: string[] = [];

  switch (ppa.encoder) {
    case FFmpegEncoderEnum.CPU: {
      const { videoCodec, crf } = ppa[FFmpegEncoderEnum.CPU];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.CPU, crf);
      if (crf === 0) {
        videoCodecArgs.push(
          "-c:v:0",
          videoCodec,
          "-preset",
          preset,
          ...(isHevcCodec(videoCodec) ? ["-x265-params", "lossless=1"] : ["-crf", "0"]),
        );
      } else {
        videoCodecArgs.push("-c:v:0", videoCodec, "-preset", preset, "-crf", String(crf));
      }
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push("-tag:v:0", "hvc1");
      break;
    }

    case FFmpegEncoderEnum.NVIDIA: {
      const { videoCodec, cq } = ppa[FFmpegEncoderEnum.NVIDIA];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.NVIDIA, cq);
      if (cq === 0) {
        videoCodecArgs.push("-c:v:0", videoCodec, "-preset", preset, "-tune", "lossless");
      } else {
        videoCodecArgs.push(
          "-c:v:0",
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
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push("-tag:v:0", "hvc1");
      break;
    }

    case FFmpegEncoderEnum.AMD: {
      const { videoCodec, qp } = ppa[FFmpegEncoderEnum.AMD];
      const effectiveQp = qp >= 0 ? qp : 20;
      const qualityPreset = derivePresetFromQuality(FFmpegEncoderEnum.AMD, effectiveQp);
      videoCodecArgs.push(
        "-c:v:0",
        videoCodec,
        "-quality",
        qualityPreset,
        "-rc",
        "cqp",
        "-qp_i",
        String(effectiveQp),
        "-qp_p",
        String(effectiveQp),
      );
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push("-tag:v:0", "hvc1");
      break;
    }

    case FFmpegEncoderEnum.INTEL: {
      const { videoCodec, globalQuality } = ppa[FFmpegEncoderEnum.INTEL];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.INTEL, globalQuality);
      videoCodecArgs.push(
        "-c:v:0",
        videoCodec,
        "-preset",
        preset,
        "-global_quality",
        String(globalQuality),
      );
      if (isMp4OrMov && isHevcCodec(videoCodec)) videoCodecArgs.push("-tag:v:0", "hvc1");
      break;
    }
  }

  const args = [
    "-y",
    "-i",
    options.inputPath,
    "-map",
    "0:v:0",
    "-map",
    "0:a?",
    "-map",
    "0:s?",
    ...(options.hasAttachedPic ? ["-map", "0:v:1"] : []),
    "-map_metadata",
    "0",
    "-map_chapters",
    "0",
    ...(options.convertHdrToSdr ? ["-filter:v:0", HDR_TO_SDR_FILTER] : []),
    ...videoCodecArgs,
    ...(options.convertHdrToSdr
      ? [
          "-color_primaries",
          "bt709",
          "-color_trc",
          "bt709",
          "-colorspace",
          "bt709",
          "-color_range",
          "tv",
        ]
      : []),
    "-c:a",
    ppa.audioCodec,
    "-c:s",
    "copy",
    ...(options.hasAttachedPic ? ["-c:v:1", "copy", "-disposition:v:1", "attached_pic"] : []),
    ...(options.progressFile ? ["-progress", options.progressFile, "-stats_period", "0.5"] : []),
    options.outputPath,
  ];
  return args;
};

export const buildPostProcessorArgs = (
  ppa: FFmpegAPI,
  targetOverride?: FFmpegTargetEnum,
  containerFormat?: string,
  progressFile?: string,
): string => {
  const args: string[] = [`-c:a ${ppa.audioCodec}`];

  const isMp4OrMov = containerFormat === "mp4" || containerFormat === "mov";

  switch (ppa.encoder) {
    case FFmpegEncoderEnum.CPU: {
      const { videoCodec, crf } = ppa[FFmpegEncoderEnum.CPU];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.CPU, crf);
      if (crf === 0) {
        args.push(
          `-c:v ${videoCodec}`,
          `-preset ${preset}`,
          ...(isHevcCodec(videoCodec) ? ["-x265-params lossless=1"] : ["-crf 0"]),
        );
      } else {
        args.push(`-c:v ${videoCodec}`, `-preset ${preset}`, `-crf ${crf}`);
      }
      if (isMp4OrMov && isHevcCodec(videoCodec)) args.push("-tag:v hvc1");
      break;
    }

    case FFmpegEncoderEnum.NVIDIA: {
      const { videoCodec, cq } = ppa[FFmpegEncoderEnum.NVIDIA];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.NVIDIA, cq);
      if (cq === 0) {
        args.push(`-c:v ${videoCodec}`, `-preset ${preset}`, "-tune lossless");
      } else {
        args.push(`-c:v ${videoCodec}`, `-preset ${preset}`, "-rc vbr", `-cq ${cq}`, "-b:v 0");
      }
      if (isMp4OrMov && isHevcCodec(videoCodec)) args.push("-tag:v hvc1");
      break;
    }

    case FFmpegEncoderEnum.AMD: {
      const { videoCodec, qp } = ppa[FFmpegEncoderEnum.AMD];
      const effectiveQp = qp >= 0 ? qp : 20;
      const qualityPreset = derivePresetFromQuality(FFmpegEncoderEnum.AMD, effectiveQp);
      args.push(
        `-c:v ${videoCodec}`,
        `-quality ${qualityPreset}`,
        "-rc cqp",
        `-qp_i ${effectiveQp}`,
        `-qp_p ${effectiveQp}`,
      );
      if (isMp4OrMov && isHevcCodec(videoCodec)) args.push("-tag:v hvc1");
      break;
    }

    case FFmpegEncoderEnum.INTEL: {
      const { videoCodec, globalQuality } = ppa[FFmpegEncoderEnum.INTEL];
      const preset = derivePresetFromQuality(FFmpegEncoderEnum.INTEL, globalQuality);
      args.push(`-c:v ${videoCodec}`, `-preset ${preset}`, `-global_quality ${globalQuality}`);
      if (isMp4OrMov && isHevcCodec(videoCodec)) args.push("-tag:v hvc1");
      break;
    }
  }

  if (progressFile) {
    args.push(`-progress ${formatProgressFileArg(progressFile)}`, "-stats_period 0.5");
  }

  return `${targetOverride ?? ppa.target}${args.join(" ")}`;
};

export const buildVideoArgs = (
  video: VideoPreferences,
  options?: { readonly progressFile?: string },
): string[] => {
  const args: string[] = [];

  if (video.preset === "best") {
    args.push(
      "-f",
      "bestvideo+bestaudio/best",
      "--merge-output-format",
      VideoMergeOutputFormatEnum.MP4,
      "--write-subs",
      "--embed-thumbnail",
      "--embed-metadata",
      "--embed-chapters",
      "--embed-subs",
    );
    return args;
  }

  const { videoFormat, subtitle, postProcessing } = video.custom;

  args.push("--format", normalizeVideoFormatSelector(videoFormat.format));
  const sortValue = buildFormatSortValue(videoFormat.formatSort);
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
  args.push("--merge-output-format", videoFormat.mergeOutputFormat);

  const canEmbedSubs = SUB_EMBED_VIDEO_FMTS.includes(videoFormat.mergeOutputFormat);
  const willEmbedSubs = postProcessing.embedSubs && canEmbedSubs && !postProcessing.noEmbedSubs;

  if (subtitle) {
    if (subtitle.writeSubs || (willEmbedSubs && !subtitle.noWriteSubs)) {
      args.push("--write-subs");
    }
    if (subtitle.noWriteSubs) args.push("--no-write-subs");
    if (subtitle.writeAutoSubs) args.push("--write-auto-subs");
    if (subtitle.noWriteAutoSubs) args.push("--no-write-auto-subs");
    if (subtitle.listSubs) args.push("--list-subs");
    if (subtitle.subFormat) args.push("--sub-format", subtitle.subFormat);
    if (subtitle.subLangs) args.push("--sub-langs", subtitle.subLangs);
  } else if (willEmbedSubs) {
    args.push("--write-subs");
  }

  if (postProcessing.remuxVideo) args.push("--remux-video", postProcessing.remuxVideo);
  if (postProcessing.recodeVideo) args.push("--recode-video", postProcessing.recodeVideo);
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
  if (postProcessing.convertThumbnails) {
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

  if (
    postProcessing.postProcessorArgs.enabled &&
    postProcessing.postProcessorArgs.keepHdr !== false
  ) {
    const ppa = postProcessing.postProcessorArgs;
    const outputContainer = postProcessing.recodeVideo ?? videoFormat.mergeOutputFormat;
    if (ppa.target === FFmpegTargetEnum.FFMPEG || ppa.target === FFmpegTargetEnum.MERGER_FFMPEG) {
      if (!postProcessing.recodeVideo && !postProcessing.remuxVideo) {
        args.push("--recode-video", videoFormat.mergeOutputFormat);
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

/**
 * Builds a unique yt-dlp `--output` template next to `existingFilePath`
 * (e.g. `/dir/Video.mp4` → `/dir/Video (2).%(ext)s`) while escaping literal `%`.
 */
export const computeCopyOutputTemplate = (
  existingFilePath: string,
  fileExists: (candidate: string) => boolean = existsSync,
): string => {
  const dir = dirname(existingFilePath);
  const ext = extname(existingFilePath);
  const stem = basename(existingFilePath, ext).replace(/ \(\d+\)$/, "");
  let n = 2;
  while (fileExists(join(dir, `${stem} (${n})${ext}`))) {
    n += 1;
  }
  const escapedStem = `${stem} (${n})`.replaceAll("%", "%%");
  return join(dir, `${escapedStem}.%(ext)s`);
};

const replaceOutputFlag = (args: ReadonlyArray<string>, outputTemplate: string): string[] => {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "-o" || arg === "--output") {
      i += 1;
      continue;
    }
    if (arg.startsWith("--output=") || (arg.startsWith("-o") && arg.length > 2)) {
      continue;
    }
    out.push(arg);
  }
  out.push("--output", outputTemplate);
  return out;
};

export const buildDownloadArgs = (
  url: string,
  preferences: Preferences,
  ffmpegPath: string,
  options?: {
    readonly nodePath?: string;
    readonly overwrite?: boolean;
    readonly outputTemplate?: string;
    readonly progressFile?: string;
  },
): string[] => {
  const rawCustomArgs = stripJsRuntimeFlags(
    parseCustomYtDlpArgs(preferences.base.general.customArgs),
  );
  const customArgs = options?.overwrite
    ? rawCustomArgs.filter(
        (arg) => arg !== "-w" && arg !== "--no-overwrites" && arg !== "--no-force-overwrites",
      )
    : rawCustomArgs;
  const hasExplicitQuiet = hasCliFlag(customArgs, ["-q", "--quiet"]);
  const defaultArgs = [
    "--print",
    "before_dl:before_dl:%(title)s|%(thumbnail)s|%(duration)s|%(filesize,filesize_approx)s",
    "--print",
    "after_move:after_move:%(filepath)s",
    ...(hasCliFlag(customArgs, ["--ffmpeg-location"]) ? [] : ["--ffmpeg-location", ffmpegPath]),
    "--newline",
    "--progress",
    "--progress-template",
    "download:progress:%(progress.downloaded_bytes)s|%(progress.total_bytes,progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
    ...(hasExplicitQuiet ? [] : ["--no-quiet"]),
  ];

  if (customArgs.length > 0) {
    const runtimeArgs: string[] = [
      "--js-runtimes",
      options?.nodePath ? `node:${options.nodePath}` : JsRuntimesEnum.NODE,
    ];
    if (
      !options?.outputTemplate &&
      preferences.base.filesystem.output &&
      !hasCustomOutputFlag(customArgs)
    ) {
      runtimeArgs.push("--paths", `home:${preferences.base.filesystem.output}`);
    }
    const baseCustomArgs = options?.outputTemplate
      ? replaceOutputFlag(customArgs, options.outputTemplate)
      : customArgs;
    const overwriteArgs = options?.overwrite ? ["--force-overwrites"] : [];
    return [...defaultArgs, ...runtimeArgs, ...baseCustomArgs, ...overwriteArgs, url];
  }

  const baseArgs = buildBaseArgs(preferences.base, options?.nodePath);
  const typeArgs =
    preferences.type === "audio"
      ? buildAudioArgs(preferences.audio)
      : buildVideoArgs(preferences.video, { progressFile: options?.progressFile });

  const combinedArgs = [...defaultArgs, ...baseArgs, ...typeArgs];
  // A playlist URL means the whole playlist, even when the
  // "no playlist" preference is on (it governs single-video links
  // that happen to carry a list parameter).
  const playlistResolved = isPlaylistUrl(url)
    ? combinedArgs.filter((arg) => arg !== "--no-playlist")
    : combinedArgs;
  const outputResolved = options?.outputTemplate
    ? replaceOutputFlag(playlistResolved, options.outputTemplate)
    : playlistResolved;
  const effectiveArgs = options?.overwrite
    ? [
        ...outputResolved.filter(
          (arg) => arg !== "--no-overwrites" && arg !== "--no-force-overwrites",
        ),
        "--force-overwrites",
      ]
    : outputResolved;
  return [...resolveConflictingFlags(effectiveArgs), url];
};
