import {
  type DownloadCancelPayload,
  type DownloadCompletePayload,
  type DownloadErrorPayload,
  type DownloadExistsPayload,
  type DownloadInitPayload,
  type DownloadOverrides,
  DownloadOverridesSchema,
  type DownloadPausedPayload,
  type DownloadProgressPayload,
  type DownloadResumedPayload,
  type DownloadStagePayload,
  type DownloadStartPayload,
} from "@grabbr/contracts/rpc";
import {
  DEFAULT_MAX_CONCURRENT_DOWNLOADS,
  DownloadModeEnum,
  MediaTypeEnum,
  type Preferences,
} from "@grabbr/shared/preferences";
import { sourceForUrl as sharedSourceForUrl } from "@grabbr/shared/url";
import {
  buildDownloadSectionArg,
  normalizeAudioLanguage,
  normalizeVideoFormatSelector,
} from "@grabbr/shared/ytdlp";
import { Schema } from "effect";
import { toast } from "svelte-sonner";
import { SvelteSet } from "svelte/reactivity";

import { preferences } from "#lib/preferences.svelte";
import { rpc } from "#lib/rpc";

export type DownloadStatus = "waiting" | "downloading" | "paused" | "exists" | "done" | "failed";
export type MediaType = "audio" | "video";

export type DownloadItem = {
  id: string;
  url: string;
  title: string;
  status: DownloadStatus;
  mediaType: MediaType;
  source: string;
  summary: string;
  thumbnail?: string;
  duration?: number;
  totalBytes?: number;
  downloadedBytes: number;
  speed?: number;
  eta?: number;
  stage?: string;
  stagePercent?: number;
  stageSince?: number;
  filePath?: string;
  replacePromptDismissed?: boolean;
  error?: string;
  completedAt?: number;
  isPlaylist?: boolean;
  playlistIndex?: number;
  playlistCount?: number;
  playlistItems?: string;
  overrides?: DownloadOverrides;
  vertical: boolean;
};

export const sourceForUrl = (url: string): string => sharedSourceForUrl(url);

export const buildRetryRequest = (item: DownloadItem, mode: "default" | "replace" | "copy") => ({
  url: item.url,
  ...(mode === "replace" ? { overwrite: true } : {}),
  ...(mode !== "default" && item.filePath ? { saveAsPath: item.filePath } : {}),
  ...(item.playlistItems ? { playlistItems: item.playlistItems } : {}),
  overrides: { ...$state.snapshot(item.overrides), type: item.overrides?.type ?? item.mediaType },
});

export const summaryForPreferences = (data: Preferences, overrides?: DownloadOverrides): string => {
  const mediaType = overrides?.type ?? data.type;
  const parts: string[] = [];

  if (mediaType === MediaTypeEnum.AUDIO) {
    const audioFormat = overrides?.audioFormat ?? data.audio.custom.postProcessing.audioFormat;
    parts.push(audioFormat.toUpperCase());
  } else {
    const rawFormat = overrides?.videoFormat ?? data.video.custom.videoFormat.format;
    const format = normalizeVideoFormatSelector(rawFormat);
    const heightMatch = /height<=(\d+)/.exec(format);
    const quality = overrides?.exactFormat
      ? `Streams ${overrides.exactFormat}`
      : heightMatch
        ? `${heightMatch[1]!}p`
        : format === "bv+ba/best"
          ? "Highest"
          : "Custom";
    const container =
      overrides?.mergeOutputFormat ?? data.video.custom.videoFormat.mergeOutputFormat;
    parts.push(`${quality} ${container.toUpperCase()}`);
  }

  const rawAudioLang =
    overrides?.audioLang !== undefined
      ? (overrides.audioLang ?? undefined)
      : mediaType === MediaTypeEnum.AUDIO
        ? data.audio.custom.audioLang
        : data.video.custom.videoFormat.audioLang;
  const audioLang = normalizeAudioLanguage(rawAudioLang);
  if (audioLang && !overrides?.exactFormat) {
    parts.push(audioLang.toUpperCase());
  }

  if (
    mediaType === MediaTypeEnum.VIDEO &&
    (overrides?.subtitleMode === "save" || overrides?.subtitleMode === "embed_save")
  ) {
    parts.push(overrides.convertSubs ? overrides.convertSubs.toUpperCase() : "Subs");
  }

  if (overrides?.clipStart !== undefined || overrides?.clipEnd !== undefined) {
    const section = buildDownloadSectionArg(overrides.clipStart, overrides.clipEnd);
    if (section.section) {
      parts.push(section.section.slice(1));
    }
  }

  return parts.join(" · ");
};

export const ensureOutputDirectory = async (promptWhenAskSet: boolean): Promise<boolean> => {
  await preferences.whenSaved();
  const { downloadMode, base } = preferences.data;
  const ask = downloadMode === DownloadModeEnum.ASK && promptWhenAskSet;
  if (!ask && base.filesystem.output) return true;

  const selectedPath = await rpc.request.selectFolder();
  if (!selectedPath) return false;
  return preferences.update("base.filesystem.output", selectedPath);
};

const isTerminal = (item: DownloadItem): boolean =>
  item.status === "done" || item.status === "failed" || item.status === "exists";

const STORAGE_KEY = "grabbr-downloads-v1";
const isDownloadOverrides = Schema.is(DownloadOverridesSchema);

const resetPlaylistProgress = (item: DownloadItem, nextIndex: number | undefined): void => {
  if (nextIndex === undefined || item.playlistIndex === nextIndex) return;
  item.playlistIndex = nextIndex;
  item.downloadedBytes = 0;
  item.totalBytes = undefined;
  item.duration = undefined;
  item.speed = undefined;
  item.eta = undefined;
  item.stage = undefined;
  item.stageSince = undefined;
  item.stagePercent = undefined;
};

const persistDownloads = (items: ReadonlyArray<DownloadItem>): void => {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Storage full/blocked: persistence is best-effort.
  }
};

/**
 * Restore interrupted jobs as recent failures. Without a timestamp, history
 * trimming treats these jobs as the oldest and drops them before users can retry.
 */
export const loadPersistedDownloads = (): DownloadItem[] => {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DownloadItem[];
    if (!Array.isArray(parsed)) return [];
    const restoredAt = Date.now();
    const seen = new Set<string>();
    return parsed
      .filter((item) => {
        if (
          !item ||
          typeof item.id !== "string" ||
          !item.id ||
          seen.has(item.id) ||
          typeof item.url !== "string" ||
          typeof item.title !== "string" ||
          typeof item.source !== "string" ||
          (item.mediaType !== "video" && item.mediaType !== "audio") ||
          (item.overrides !== undefined && !isDownloadOverrides(item.overrides)) ||
          (item.thumbnail != null && typeof item.thumbnail !== "string") ||
          (item.playlistItems != null && typeof item.playlistItems !== "string") ||
          (item.filePath != null && typeof item.filePath !== "string") ||
          (item.status === "exists" && (!item.url.trim() || !item.filePath?.trim())) ||
          !["waiting", "downloading", "paused", "exists", "failed", "done"].includes(item.status)
        )
          return false;
        seen.add(item.id);
        return true;
      })
      .map((item) =>
        item.status === "downloading" || item.status === "waiting" || item.status === "paused"
          ? {
              ...item,
              status: "failed" as const,
              completedAt: restoredAt,
              error:
                item.error ??
                "App closed before this download finished. Select Retry to restart it.",
              stage: undefined,
              stagePercent: undefined,
              stageSince: undefined,
              speed: undefined,
              eta: undefined,
            }
          : item,
      );
  } catch {
    return [];
  }
};

export class DownloadsState {
  items = $state<Array<DownloadItem>>([]);
  readonly busyRetryIds = new SvelteSet<string>();
  private readonly recentlyRemovedIds = new Map<string, number>();
  private activeBatches = 0;
  private pendingSave?: ReturnType<typeof setTimeout>;

  get pendingReplaceItem(): DownloadItem | undefined {
    return this.items.find((item) => item.status === "exists" && !item.replacePromptDismissed);
  }

  dismissReplacePrompt(id: string): void {
    const item = this.find(id);
    if (item?.status !== "exists" || item.replacePromptDismissed) return;
    item.replacePromptDismissed = true;
    this.persist();
  }

  private rememberRemoved(id: string): void {
    this.recentlyRemovedIds.set(id, Date.now());
    while (this.recentlyRemovedIds.size > 256) {
      const oldestId = this.recentlyRemovedIds.keys().next().value;
      if (oldestId === undefined) break;
      this.recentlyRemovedIds.delete(oldestId);
    }
  }

  private wasRecentlyRemoved(id: string): boolean {
    const removedAt = this.recentlyRemovedIds.get(id);
    return removedAt !== undefined && Date.now() - removedAt <= 30_000;
  }

  activeCountExcluding(id?: string, stopAt = Infinity): number {
    let count = 0;
    for (const item of this.items) {
      if (item.id === id || (item.status !== "downloading" && item.status !== "paused")) continue;
      if (++count >= stopAt) break;
    }
    return count;
  }

  initialStatus(id: string): "waiting" | "downloading" {
    return this.activeCountExcluding(id, DEFAULT_MAX_CONCURRENT_DOWNLOADS) >=
      DEFAULT_MAX_CONCURRENT_DOWNLOADS
      ? "waiting"
      : "downloading";
  }

  get activeCount(): number {
    return this.activeCountExcluding();
  }

  get hasCompleted(): boolean {
    return this.items.some((item) => item.status === "done");
  }

  get hasFailed(): boolean {
    return this.items.some((item) => item.status === "failed");
  }

  get latestResult(): DownloadItem | undefined {
    let latest: DownloadItem | undefined;
    for (const item of this.items) {
      if (item.status !== "done" && item.status !== "failed") continue;
      if (!latest || (item.completedAt ?? 0) > (latest.completedAt ?? 0)) latest = item;
    }
    return latest;
  }

  // Start requests in order. Only batch the synchronous storage writes so early
  // events, history limits and the visible queue still update immediately.
  async runBatch<T>(entries: readonly T[], start: (entry: T) => Promise<void>): Promise<void> {
    this.activeBatches++;
    try {
      for (const entry of entries) await start(entry);
    } finally {
      this.activeBatches--;
      this.flushPendingHistory();
    }
  }

  flushPendingHistory(): void {
    if (this.pendingSave === undefined) return;
    clearTimeout(this.pendingSave);
    this.pendingSave = undefined;
    persistDownloads(this.items);
  }

  // Only new completed or failed rows can push history over its limit.
  private persistResult(): void {
    this.pruneHistory(preferences.data.downloadHistoryLimit);
    this.persist();
  }

  private persist(): void {
    if (this.activeBatches) {
      // Checkpoint even if the next request takes a long time.
      this.pendingSave ??= setTimeout(() => this.flushPendingHistory(), 100);
      return;
    }
    persistDownloads(this.items);
  }

  private pruneHistory(limit: number): void {
    if (this.items.length <= limit) return;
    // A retry can finish before startDownload returns its ID. Counting both
    // attempts would evict an unrelated row, possibly the next one to retry.
    const completed = this.items.filter(
      (item) =>
        item.status === "done" || (item.status === "failed" && !this.busyRetryIds.has(item.id)),
    );
    const excess = completed.length - limit;
    if (excess <= 0) return;

    completed.sort((a, b) => (a.completedAt ?? 0) - (b.completedAt ?? 0));
    const pruned = completed.slice(0, excess);
    for (const item of pruned) this.rememberRemoved(item.id);
    const oldest = new Set(pruned);
    this.items = this.items.filter((item) => !oldest.has(item));
  }

  trimHistory(limit: number): void {
    this.pruneHistory(limit);
    persistDownloads(this.items);
  }

  private find(id: string): DownloadItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  add(item: DownloadItem): void {
    // A fast failure/completion event can beat the startDownload RPC response.
    // If history retention already pruned that terminal row, don't recreate it
    // as a permanently active item when the response arrives.
    if (this.wasRecentlyRemoved(item.id)) return;

    const existing = this.find(item.id);
    if (!existing) {
      this.items.unshift(item);
      if (item.status === "done" || item.status === "failed") this.persistResult();
      else this.persist();
      return;
    }
    const keepStatus = existing.status !== "waiting" ? existing.status : item.status;
    const keepTitle =
      existing.title && existing.title !== existing.url ? existing.title : item.title;
    Object.assign(existing, {
      ...item,
      status: keepStatus,
      title: keepTitle,
      thumbnail: existing.thumbnail ?? item.thumbnail,
      duration: existing.duration ?? item.duration,
      totalBytes: existing.totalBytes ?? item.totalBytes,
      downloadedBytes: Math.max(item.downloadedBytes, existing.downloadedBytes),
      speed: existing.speed ?? item.speed,
      eta: existing.eta ?? item.eta,
      stage: existing.stage ?? item.stage,
      stagePercent: existing.stagePercent ?? item.stagePercent,
      stageSince: existing.stageSince ?? item.stageSince,
      filePath: existing.filePath ?? item.filePath,
      error: existing.error ?? item.error,
      completedAt: existing.completedAt ?? item.completedAt,
      isPlaylist: existing.isPlaylist ?? item.isPlaylist,
      playlistIndex: existing.playlistIndex ?? item.playlistIndex,
      playlistCount: existing.playlistCount ?? item.playlistCount,
      playlistItems: existing.playlistItems ?? item.playlistItems,
      vertical: item.vertical || existing.vertical,
    });
    this.persist();
  }

  applyInit({ id, url, source }: DownloadInitPayload): void {
    if (this.wasRecentlyRemoved(id)) return;
    const existing = this.find(id);
    if (existing) {
      if (isTerminal(existing)) return;
      existing.url = url;
      existing.source = source ?? sourceForUrl(url);
      if (existing.status === "waiting") {
        existing.status = "downloading";
      }
      this.persist();
      return;
    }
    this.items.unshift({
      id,
      url,
      title: url,
      status: "downloading",
      mediaType: preferences.data.type,
      source: source ?? sourceForUrl(url),
      summary: "",
      downloadedBytes: 0,
      vertical: false,
    });
    this.persist();
  }

  applyStart(payload: DownloadStartPayload): void {
    if (this.wasRecentlyRemoved(payload.id)) return;
    const existing = this.find(payload.id);
    if (existing && isTerminal(existing)) return;
    if (!existing) {
      this.items.unshift({
        id: payload.id,
        url: "",
        title: payload.name,
        status: "downloading",
        mediaType: preferences.data.type,
        source: payload.source ?? "External",
        summary: "",
        thumbnail: payload.thumbnail,
        duration: payload.duration,
        totalBytes: payload.totalBytes,
        isPlaylist: payload.isPlaylist,
        playlistIndex: payload.playlistIndex,
        playlistCount: payload.playlistCount,
        downloadedBytes: 0,
        vertical: false,
      });
      this.persist();
      return;
    }
    resetPlaylistProgress(existing, payload.playlistIndex);
    if (payload.name) existing.title = payload.name;
    if (payload.source) existing.source = payload.source;
    existing.stage = undefined;
    existing.stageSince = undefined;
    existing.stagePercent = undefined;
    if (payload.thumbnail) existing.thumbnail = payload.thumbnail;
    if (payload.duration !== undefined) existing.duration = payload.duration;
    if (payload.totalBytes !== undefined) existing.totalBytes = payload.totalBytes;
    if (payload.isPlaylist !== undefined) existing.isPlaylist = payload.isPlaylist;
    if (payload.playlistCount !== undefined) existing.playlistCount = payload.playlistCount;
    if (existing.status === "waiting") existing.status = "downloading";
    this.persist();
  }

  applyProgress(payload: DownloadProgressPayload): void {
    const existing = this.find(payload.id);
    if (!existing || existing.status === "paused" || isTerminal(existing)) return;
    resetPlaylistProgress(existing, payload.playlistIndex);
    if (payload.playlistCount !== undefined) {
      existing.playlistCount = payload.playlistCount;
      if (payload.playlistCount > 1) existing.isPlaylist = true;
    }
    const streamRestarted =
      payload.downloadedBytes < existing.downloadedBytes &&
      ((payload.totalBytesEstimate !== undefined &&
        payload.totalBytesEstimate !== existing.totalBytes) ||
        payload.downloadedBytes < existing.downloadedBytes * 0.5);
    if (streamRestarted) {
      existing.downloadedBytes = payload.downloadedBytes;
      existing.totalBytes = payload.totalBytesEstimate;
      existing.stage = undefined;
    } else {
      existing.downloadedBytes = Math.max(existing.downloadedBytes, payload.downloadedBytes);
      if (payload.totalBytesEstimate !== undefined) {
        existing.totalBytes = payload.totalBytesEstimate;
      } else if (
        existing.totalBytes !== undefined &&
        existing.downloadedBytes > existing.totalBytes
      ) {
        // A new track can extend the aggregate beyond the last known total.
        existing.totalBytes = undefined;
      }
    }
    const streamDone =
      existing.totalBytes !== undefined &&
      existing.totalBytes > 0 &&
      existing.downloadedBytes >= existing.totalBytes;
    existing.speed = streamDone ? undefined : payload.speed;
    existing.eta = streamDone ? undefined : payload.eta;
    if (existing.status === "waiting") existing.status = "downloading";
  }

  applyStage({ id, stage, percent }: DownloadStagePayload): void {
    const existing = this.find(id);
    if (!existing) return;
    if (isTerminal(existing)) return;
    const prevStage = existing.stage;
    existing.stage = stage || undefined;
    existing.stagePercent = stage ? percent : undefined;
    if (stage) {
      if (!prevStage) existing.stageSince = Date.now();
      existing.speed = undefined;
      existing.eta = undefined;
    } else {
      existing.stageSince = undefined;
    }
  }

  applyComplete(payload: DownloadCompletePayload): void {
    if (this.wasRecentlyRemoved(payload.id)) return;
    const existing = this.find(payload.id);
    if (existing && isTerminal(existing)) return;
    // Keep the previous working file in history until a successful replacement,
    // even when the completion event beats the retry RPC response.
    if (payload.filePath && !payload.playlistCount) {
      this.items = this.items.filter((item) => {
        if (item.status !== "done" || item.playlistCount || item.filePath !== payload.filePath)
          return true;
        this.rememberRemoved(item.id);
        return false;
      });
    }
    const completedAt = Date.now();
    if (!existing) {
      this.items.unshift({
        id: payload.id,
        url: "",
        title: payload.name,
        status: "done",
        mediaType: preferences.data.type,
        source: "External",
        summary: "",
        downloadedBytes: 0,
        filePath: payload.filePath,
        playlistCount: payload.playlistCount,
        completedAt,
        vertical: false,
      });
      this.persistResult();
      return;
    }
    existing.status = "done";
    existing.completedAt = completedAt;
    existing.stage = undefined;
    existing.stagePercent = undefined;
    existing.stageSince = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    if (payload.name) existing.title = payload.name;
    existing.filePath = payload.filePath;
    existing.playlistIndex = undefined;
    if (payload.playlistCount !== undefined) existing.playlistCount = payload.playlistCount;
    this.persistResult();
  }

  applyExists(payload: DownloadExistsPayload): void {
    if (this.wasRecentlyRemoved(payload.id)) return;
    const existing = this.find(payload.id);
    if (existing && isTerminal(existing)) return;
    if (!existing) {
      this.items.unshift({
        id: payload.id,
        url: payload.url,
        title: payload.name || payload.url,
        status: "exists",
        mediaType: preferences.data.type,
        source: sourceForUrl(payload.url),
        summary: "",
        downloadedBytes: 0,
        filePath: payload.filePath,
        playlistItems: payload.playlistItem?.toString(),
        vertical: false,
      });
      this.persist();
      return;
    }
    existing.status = "exists";
    if (payload.playlistItem !== undefined) existing.playlistItems = String(payload.playlistItem);
    existing.stage = undefined;
    existing.stagePercent = undefined;
    existing.stageSince = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    existing.error = undefined;
    if (payload.url) existing.url = payload.url;
    if (payload.name) existing.title = payload.name;
    existing.filePath = payload.filePath;
    this.persist();
  }

  skipExisting(id: string): void {
    this.remove(id);
  }

  applyError(payload: DownloadErrorPayload): void {
    if (this.wasRecentlyRemoved(payload.id)) return;
    const existing = this.find(payload.id);
    if (existing && isTerminal(existing)) return;
    if (preferences.data.downloadHistoryLimit === 0) {
      toast.error(payload.msg, { richColors: true });
    }
    const completedAt = Date.now();
    if (!existing) {
      this.items.unshift({
        id: payload.id,
        url: "",
        title: payload.name || "Download failed",
        status: "failed",
        mediaType: preferences.data.type,
        source: "External",
        summary: "",
        downloadedBytes: 0,
        error: payload.msg,
        completedAt,
        vertical: false,
      });
      this.persistResult();
      return;
    }
    existing.status = "failed";
    existing.completedAt = completedAt;
    existing.stage = undefined;
    existing.stagePercent = undefined;
    existing.stageSince = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    existing.error = payload.msg;
    if (payload.name && payload.name !== "Download failed") existing.title = payload.name;
    this.persistResult();
  }

  applyCancel({ id }: DownloadCancelPayload): void {
    const item = this.find(id);
    if (!item || !isTerminal(item)) this.remove(id);
  }

  applyPaused({ id }: DownloadPausedPayload): void {
    const existing = this.find(id);
    if (!existing) return;
    if (isTerminal(existing)) return;
    existing.status = "paused";
    existing.speed = undefined;
    existing.eta = undefined;
    existing.stageSince = undefined;
    this.persist();
  }

  applyResumed({ id }: DownloadResumedPayload): void {
    const existing = this.find(id);
    if (existing && existing.status === "paused") {
      existing.status = "downloading";
      if (existing.stage) existing.stageSince = Date.now();
    }
    this.persist();
  }

  remove(id: string): void {
    this.rememberRemoved(id);
    this.items = this.items.filter((item) => item.id !== id);
    this.persist();
  }

  async retry(item: DownloadItem, mode: "default" | "replace" | "copy" = "default"): Promise<void> {
    if (this.busyRetryIds.has(item.id) || !item.url || !this.items.includes(item)) return;
    this.busyRetryIds.add(item.id);
    try {
      if (mode === "default") {
        if (!(await ensureOutputDirectory(false))) return;
      } else {
        if (!item.filePath) return;
        await preferences.whenSaved();
      }
      if (!this.items.includes(item)) return;
      const request = buildRetryRequest(item, mode);
      const summary = summaryForPreferences(preferences.data, request.overrides);
      const newId = await rpc.request.startDownload(request);
      this.applyRetry(item, newId, { mediaType: request.overrides.type, summary });
    } finally {
      this.busyRetryIds.delete(item.id);
      // If the request was cancelled or rejected, the original counts again.
      if (item.status === "failed" && this.items.includes(item)) this.persistResult();
    }
  }

  applyRetry(
    original: DownloadItem,
    newId: string,
    meta: { mediaType: MediaType; summary: string },
  ): void {
    const oldId = original.id;
    if (this.wasRecentlyRemoved(newId)) {
      this.remove(oldId);
      return;
    }
    this.rememberRemoved(oldId);
    // An early result can evict the original from history before the RPC returns.
    // Keep the result's live state and recover the request from the caller.
    const arrivedItem = this.find(newId);
    const retry: DownloadItem = {
      ...(arrivedItem ?? {
        id: newId,
        status: this.initialStatus(newId),
        downloadedBytes: 0,
        vertical: false,
      }),
      url: original.url,
      title: arrivedItem?.title || original.url,
      source: original.source,
      mediaType: meta.mediaType,
      summary: meta.summary,
      isPlaylist: arrivedItem?.isPlaylist ?? original.isPlaylist,
      playlistItems: arrivedItem?.playlistItems ?? original.playlistItems,
      overrides: original.overrides,
    };

    if (arrivedItem && this.find(oldId)) {
      this.items = this.items.filter((item) => item.id !== newId);
    }
    const index = this.items.findIndex((item) => item.id === oldId || item.id === newId);
    if (index === -1) this.items.unshift(retry);
    else this.items[index] = retry;
    this.persist();
  }

  clearCompleted(): void {
    const removed = this.items.filter((item) => item.status === "done");
    for (const item of removed) this.rememberRemoved(item.id);
    this.items = this.items.filter((item) => item.status !== "done");
    this.persist();
  }

  clearFailed(): void {
    const removed = this.items.filter((item) => item.status === "failed");
    for (const item of removed) this.rememberRemoved(item.id);
    this.items = this.items.filter((item) => item.status !== "failed");
    this.persist();
  }

  markVertical(id: string): void {
    const existing = this.find(id);
    if (existing && !existing.vertical) {
      existing.vertical = true;
      this.persist();
    }
  }
}

export const downloads = new DownloadsState();
