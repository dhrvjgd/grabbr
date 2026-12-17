import type {
  DownloadCancelPayload,
  DownloadCompletePayload,
  DownloadErrorPayload,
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
} from "@grabbr/shared/ytdlp";
import { toast } from "svelte-sonner";

import { preferences } from "#lib/preferences.svelte";
import { rpc } from "#lib/rpc";

export type DownloadStatus = "waiting" | "downloading" | "paused" | "done" | "failed";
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
  if (parseCustomYtDlpArgs(data.base.general.customArgs).length > 0) {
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
    toast.error("Download location not set", { richColors: true });
    return false;
  }
  return true;
};

class DownloadsState {
  items = $state<Array<DownloadItem>>([]);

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

  private find(id: string): DownloadItem | undefined {
    return this.items.find((item) => item.id === id);
  }

  add(item: DownloadItem): void {
    const existing = this.find(item.id);
    if (!existing) {
      this.items.push(item);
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
  }

  applyInit({ id, url }: DownloadInitPayload): void {
    const existing = this.find(id);
    if (existing) {
      existing.url = url;
      existing.source = sourceForUrl(url);
      if (existing.status === "waiting") {
        existing.status = "downloading";
      }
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
      return;
    }
    existing.title = payload.name;
    existing.stage = undefined;
    if (payload.thumbnail) existing.thumbnail = payload.thumbnail;
    if (payload.duration !== undefined) existing.duration = payload.duration;
    if (payload.totalBytes !== undefined) existing.totalBytes = payload.totalBytes;
    if (existing.status === "waiting") existing.status = "downloading";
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

  applyStage({ id, stage }: DownloadStagePayload): void {
    const existing = this.find(id);
    if (!existing) return;
    existing.stage = stage || undefined;
    if (stage) {
      existing.speed = undefined;
      existing.eta = undefined;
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
      return;
    }
    existing.status = "done";
    existing.stage = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    if (payload.name) existing.title = payload.name;
    existing.filePath = payload.filePath;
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
      return;
    }
    existing.status = "failed";
    existing.stage = undefined;
    existing.speed = undefined;
    existing.eta = undefined;
    existing.error = payload.msg;
    if (payload.name && payload.name !== "Download failed") existing.title = payload.name;
  }

  applyCancel({ id }: DownloadCancelPayload): void {
    this.items = this.items.filter((item) => item.id !== id);
  }

  applyPaused({ id }: DownloadPausedPayload): void {
    const existing = this.find(id);
    if (existing) existing.status = "paused";
  }

  applyResumed({ id }: DownloadResumedPayload): void {
    const existing = this.find(id);
    if (existing && existing.status === "paused") existing.status = "downloading";
  }

  remove(id: string): void {
    this.items = this.items.filter((item) => item.id !== id);
  }

  applyRetry(oldId: string, newId: string, meta: { mediaType: MediaType; summary: string }): void {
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
      const oldIdx = this.items.indexOf(oldItem);
      this.items = this.items
        .filter((item) => item !== arrivedItem)
        .map((item, idx) => (idx === oldIdx ? arrivedItem : item));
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
    target.error = undefined;
    target.filePath = undefined;
    target.thumbnail = undefined;
    target.duration = undefined;
    target.totalBytes = undefined;
    target.vertical = false;
    target.title = target.url;
  }

  clearCompleted(): void {
    this.items = this.items.filter((item) => item.status !== "done" && item.status !== "failed");
  }

  markVertical(id: string): void {
    const existing = this.find(id);
    if (existing) existing.vertical = true;
  }
}

export const downloads = new DownloadsState();
