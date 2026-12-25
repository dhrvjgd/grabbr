import type {
  DownloadCancelPayload,
  DownloadCompletePayload,
  DownloadErrorPayload,
  DownloadExistsPayload,
  DownloadInitPayload,
  DownloadPausedPayload,
  DownloadProgressPayload,
  DownloadResumedPayload,
  DownloadStagePayload,
  DownloadStartPayload,
} from "@grabbr/contracts/rpc";
import { DownloadModeEnum, MediaTypeEnum, type Preferences } from "@grabbr/shared/preferences";
import { normalizeMediaUrl } from "@grabbr/shared/url";
import {
  hasCustomOutputFlag,
  normalizeVideoFormatSelector,
  parseCustomYtDlpArgs,
  stripJsRuntimeFlags,
} from "@grabbr/shared/ytdlp";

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
  error?: string;
  vertical: boolean;
};

export const sourceForUrl = (url: string): string => {
  try {
    const hostname = new URL(normalizeMediaUrl(url)).hostname.toLowerCase();
    if (
      hostname.includes("instagram") ||
      hostname === "instagr.am" ||
      hostname.endsWith(".instagr.am")
    ) {
      return "Instagram";
    }
    if (hostname.includes("youtube") || hostname === "youtu.be") return "YouTube";
    return "External";
  } catch {
    return "External";
  }
};

export const summaryForPreferences = (data: Preferences): string => {
  if (stripJsRuntimeFlags(parseCustomYtDlpArgs(data.base.general.customArgs)).length > 0) {
    return "Custom Args";
  }
  if (data.type === MediaTypeEnum.AUDIO) {
    return data.audio.preset === "best"
      ? "Best MP3"
      : data.audio.custom.postProcessing.audioFormat.toUpperCase();
  }
  if (data.video.preset === "best") return "Best";
  const format = normalizeVideoFormatSelector(data.video.custom.videoFormat.format);
  const heightMatch = /height<=(\d+)/.exec(format);
  const heightLabel: Record<string, string> = { "4320": "8K", "2160": "4K", "1440": "2K" };
  const quality = heightMatch
    ? (heightLabel[heightMatch[1]!] ?? `${heightMatch[1]}p`)
    : format === "bv+ba/best"
      ? "Best"
      : "Custom";
  return `${quality} ${data.video.custom.videoFormat.mergeOutputFormat.toUpperCase()}`;
};

export const ensureOutputDirectory = async (promptWhenAskSet: boolean): Promise<boolean> => {
  const { downloadMode, base } = preferences.data;
  const customArgs = parseCustomYtDlpArgs(base.general.customArgs);
  if (customArgs.length > 0 && hasCustomOutputFlag(customArgs)) {
    return true;
  }
  if (downloadMode === DownloadModeEnum.ASK) {
    if (!promptWhenAskSet && base.filesystem.output.length > 0) {
      return true;
    }
    const selectedPath = await rpc.request.selectFolder();
    if (!selectedPath) {
      return false;
    }
    await preferences.update("base.filesystem.output", selectedPath);
    return true;
  }

  if (base.filesystem.output.length < 1) {
    const selectedPath = await rpc.request.selectFolder();
    if (!selectedPath) {
      return false;
    }
    await preferences.update("base.filesystem.output", selectedPath);
    return true;
  }
  return true;
};

const STORAGE_KEY = "grabbr-downloads-v1";

const persistDownloads = (items: ReadonlyArray<DownloadItem>): void => {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Storage full/blocked: persistence is best-effort.
  }
};

/**
 * Restores the previous session's list. Anything that was mid-flight when
 * the app closed becomes a failed item whose Retry resumes yt-dlp from
 * its .part file; finished items keep their state.
 */
export const loadPersistedDownloads = (): DownloadItem[] => {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as DownloadItem[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item) =>
          item !== null &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.url === "string",
      )
      .map((item) =>
        item.status === "downloading" || item.status === "waiting" || item.status === "paused"
          ? {
              ...item,
              status: "failed" as const,
              error: item.error ?? "App closed while downloading — press Retry to resume.",
              stage: undefined,
              stageSince: undefined,
              speed: undefined,
              eta: undefined,
            }
          : item.status === "exists"
            ? {
                ...item,
                status: "done" as const,
                stage: undefined,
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

class DownloadsState {
  items = $state<Array<DownloadItem>>([]);
  private dismissedReplaceIds = $state<Array<string>>([]);
  private readonly recentlyPrunedTerminalIds = new Map<string, number>();

  get pendingReplaceItem(): DownloadItem | undefined {
    return this.items.find(
      (item) => item.status === "exists" && !this.dismissedReplaceIds.includes(item.id),
    );
  }

  dismissReplacePrompt(id: string): void {
    if (!this.dismissedReplaceIds.includes(id)) {
      this.dismissedReplaceIds.push(id);
    }
  }

  private rememberPrunedTerminal(item: DownloadItem): void {
    if (item.status !== "done" && item.status !== "failed") return;
    this.recentlyPrunedTerminalIds.set(item.id, Date.now());
    while (this.recentlyPrunedTerminalIds.size > 256) {
      const oldestId = this.recentlyPrunedTerminalIds.keys().next().value;
      if (oldestId === undefined) break;
      this.recentlyPrunedTerminalIds.delete(oldestId);
    }
  }

  private wasRecentlyPruned(id: string): boolean {
    const expiredAt = Date.now() - 30_000;
    for (const [terminalId, prunedAt] of this.recentlyPrunedTerminalIds) {
      if (prunedAt < expiredAt) this.recentlyPrunedTerminalIds.delete(terminalId);
    }
    return this.recentlyPrunedTerminalIds.has(id);
  }

  activeCountExcluding(id?: string): number {
    return this.items.filter(
      (item) => item.id !== id && (item.status === "downloading" || item.status === "paused"),
    ).length;
  }

  get activeCount(): number {
    return this.activeCountExcluding();
  }

  get hasCompleted(): boolean {
    return this.items.some((item) => item.status === "done" || item.status === "failed");
  }

  private persist(): void {
    this.pruneHistory(preferences.data.downloadHistoryLimit);
    persistDownloads(this.items);
  }

  private pruneHistory(limit: number): void {
    const completed = this.items.filter(
      (item) => item.status === "done" || item.status === "failed",
    );
    const excess = Math.max(0, completed.length - limit);
    if (excess === 0) return;

    const pruned = completed.slice(0, excess);
    for (const item of pruned) this.rememberPrunedTerminal(item);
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
    if (this.wasRecentlyPruned(item.id)) return;

    const existing = this.find(item.id);
    if (!existing) {
      this.items.push(item);
      this.persist();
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
      filePath: existing.filePath ?? item.filePath,
      error: existing.error ?? item.error,
      vertical: item.vertical || existing.vertical,
    });
    this.persist();
  }

  applyInit({ id, url }: DownloadInitPayload): void {
    const existing = this.find(id);
    if (existing) {
      existing.url = url;
      existing.source = sourceForUrl(url);
      if (existing.status === "waiting") {
        existing.status = "downloading";
      }
      this.persist();
      return;
    }
    this.items.push({
      id,
      url,
      title: url,
      status: "downloading",
      mediaType: "audio",
      source: sourceForUrl(url),
      summary: "",
      downloadedBytes: 0,
      vertical: false,
    });
    this.persist();
  }

  applyStart(payload: DownloadStartPayload): void {
    const existing = this.find(payload.id);
    if (!existing) {
      this.items.push({
        id: payload.id,
        url: "",
        title: payload.name,
        status: "downloading",
        mediaType: "audio",
        source: "External",
        summary: "",
        thumbnail: payload.thumbnail,
        duration: payload.duration,
        totalBytes: payload.totalBytes,
        downloadedBytes: 0,
        vertical: false,
      });
      this.persist();
      return;
    }
    existing.title = payload.name;
    existing.stage = undefined;
    if (payload.thumbnail) existing.thumbnail = payload.thumbnail;
    if (payload.duration !== undefined) existing.duration = payload.duration;
    if (payload.totalBytes !== undefined) existing.totalBytes = payload.totalBytes;
    if (existing.status === "waiting") existing.status = "downloading";
    this.persist();
  }

  applyProgress(payload: DownloadProgressPayload): void {
    const existing = this.find(payload.id);
    if (!existing) return;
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
    const existing = this.find(payload.id);
    if (!existing) {
      this.items.push({
        id: payload.id,
        url: "",
        title: payload.name,
        status: "done",
        mediaType: "audio",
        source: "External",
        summary: "",
        downloadedBytes: 0,
        filePath: payload.filePath,
        vertical: false,
      });
      this.persist();
      return;
    }
    existing.status = "done";
    existing.stage = undefined;
    existing.stagePercent = undefined;
    existing.stageSince = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    if (payload.name) existing.title = payload.name;
    existing.filePath = payload.filePath;
    this.dismissedReplaceIds = this.dismissedReplaceIds.filter((id) => id !== payload.id);
    this.persist();
  }

  applyExists(payload: DownloadExistsPayload): void {
    const existing = this.find(payload.id);
    if (!existing) {
      this.items.push({
        id: payload.id,
        url: payload.url,
        title: payload.name || payload.url,
        status: "exists",
        mediaType: "audio",
        source: sourceForUrl(payload.url),
        summary: "",
        downloadedBytes: 0,
        filePath: payload.filePath,
        vertical: false,
      });
      this.persist();
      return;
    }
    existing.status = "exists";
    existing.stage = undefined;
    existing.stagePercent = undefined;
    existing.stageSince = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    existing.error = undefined;
    if (payload.url) existing.url = payload.url;
    if (payload.name) existing.title = payload.name;
    existing.filePath = payload.filePath;
    this.dismissedReplaceIds = this.dismissedReplaceIds.filter((id) => id !== payload.id);
    this.persist();
  }

  skipExisting(id: string): void {
    this.remove(id);
  }

  applyError(payload: DownloadErrorPayload): void {
    const existing = this.find(payload.id);
    if (!existing) {
      this.items.push({
        id: payload.id,
        url: "",
        title: payload.name || "Download failed",
        status: "failed",
        mediaType: "audio",
        source: "External",
        summary: "",
        downloadedBytes: 0,
        error: payload.msg,
        vertical: false,
      });
      this.persist();
      return;
    }
    existing.status = "failed";
    existing.stage = undefined;
    existing.stagePercent = undefined;
    existing.stageSince = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    existing.error = payload.msg;
    if (payload.name && payload.name !== "Download failed") existing.title = payload.name;
    this.persist();
  }

  applyCancel({ id }: DownloadCancelPayload): void {
    this.dismissedReplaceIds = this.dismissedReplaceIds.filter((itemId) => itemId !== id);
    this.items = this.items.filter((item) => item.id !== id);
    this.persist();
  }

  applyPaused({ id }: DownloadPausedPayload): void {
    const existing = this.find(id);
    if (existing) existing.status = "paused";
    this.persist();
  }

  applyResumed({ id }: DownloadResumedPayload): void {
    const existing = this.find(id);
    if (existing && existing.status === "paused") existing.status = "downloading";
    this.persist();
  }

  remove(id: string): void {
    this.dismissedReplaceIds = this.dismissedReplaceIds.filter((itemId) => itemId !== id);
    this.items = this.items.filter((item) => item.id !== id);
    this.persist();
  }

  applyRetry(
    oldId: string,
    newId: string,
    meta: { mediaType: MediaType; summary: string; dedupeFilePath?: string },
  ): void {
    this.dismissedReplaceIds = this.dismissedReplaceIds.filter(
      (itemId) => itemId !== oldId && itemId !== newId,
    );
    if (meta.dedupeFilePath) {
      this.items = this.items.filter(
        (item) =>
          item.id === oldId ||
          item.id === newId ||
          !(item.status === "done" && item.filePath === meta.dedupeFilePath),
      );
    }
    const oldItem = this.find(oldId);
    const arrivedItem = this.find(newId);

    if (arrivedItem && oldItem && arrivedItem !== oldItem) {
      arrivedItem.url = oldItem.url;
      arrivedItem.source = oldItem.source;
      arrivedItem.mediaType = meta.mediaType;
      arrivedItem.summary = meta.summary;
      if (arrivedItem.title === "" || arrivedItem.title === arrivedItem.url) {
        arrivedItem.title = oldItem.url;
      }
      this.items = this.items
        .filter((item) => item !== arrivedItem)
        .map((item) => (item === oldItem ? arrivedItem : item));
      this.persist();
      return;
    }

    const target = oldItem ?? arrivedItem;
    if (!target) return;

    target.id = newId;
    target.mediaType = meta.mediaType;
    target.summary = meta.summary;
    target.status = this.activeCountExcluding(newId) >= 3 ? "waiting" : "downloading";
    target.downloadedBytes = 0;
    target.speed = undefined;
    target.eta = undefined;
    target.stage = undefined;
    target.stagePercent = undefined;
    target.stageSince = undefined;
    target.error = undefined;
    target.filePath = undefined;
    target.thumbnail = undefined;
    target.duration = undefined;
    target.totalBytes = undefined;
    target.vertical = false;
    target.title = target.url;
    this.persist();
  }

  clearCompleted(): void {
    this.items = this.items.filter((item) => item.status !== "done" && item.status !== "failed");
    this.persist();
  }

  markVertical(id: string): void {
    const existing = this.find(id);
    if (existing) {
      existing.vertical = true;
      this.persist();
    }
  }
}

export const downloads = new DownloadsState();
