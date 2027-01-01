import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";

const mocks = vi.hoisted(() => ({
  on: vi.fn((_event: string, _listener: () => void) => () => {}),
  selectFolder: vi.fn(),
  setPreferences: vi.fn(),
  getPreferences: vi.fn(),
  startDownload: vi.fn(async () => "mock-id"),
}));

vi.mock("#lib/rpc", () => ({
  rpc: {
    on: mocks.on,
    request: {
      selectFolder: mocks.selectFolder,
      setPreferences: mocks.setPreferences,
      getPreferences: mocks.getPreferences,
      startDownload: mocks.startDownload,
    },
  },
}));

vi.mock("svelte-sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";
import {
  DefaultPreferences,
  DownloadModeEnum,
  type Preferences,
  withByPath,
} from "@grabbr/shared/preferences";
import { toast } from "svelte-sonner";

import {
  buildRetryRequest,
  type DownloadItem,
  DownloadsState,
  ensureOutputDirectory,
  loadPersistedDownloads,
  sourceForUrl,
  summaryForPreferences,
} from "#lib/downloads.svelte";
import { registerUpdaterListeners } from "#lib/listeners/updater";
import { preferences } from "#lib/preferences.svelte";

const makeItem = (overrides: Partial<DownloadItem> = {}): DownloadItem => ({
  id: "id-1",
  url: "https://www.youtube.com/watch?v=abc",
  title: "https://www.youtube.com/watch?v=abc",
  status: "downloading",
  mediaType: "audio",
  source: "YouTube",
  summary: "Best MP3",
  downloadedBytes: 0,
  vertical: false,
  ...overrides,
});

const clonePrefs = (): Preferences => structuredClone(DefaultPreferences);

let downloads: DownloadsState;

beforeEach(() => {
  downloads = new DownloadsState();
  vi.clearAllMocks();
  mocks.selectFolder.mockResolvedValue("/tmp/dl");
  mocks.setPreferences.mockResolvedValue(undefined);
  preferences.data = clonePrefs();
});

describe("sourceForUrl", () => {
  it("classifies YouTube, Instagram, known sites, and external hosts", () => {
    expect(sourceForUrl("https://www.youtube.com/watch?v=abc")).toBe("YouTube");
    expect(sourceForUrl("youtu.be/abc")).toBe("YouTube");
    expect(sourceForUrl("https://www.instagram.com/reel/xyz/")).toBe("Instagram");
    expect(sourceForUrl("https://vimeo.com/123456")).toBe("Vimeo");
    expect(sourceForUrl("https://x.com/user/status/1")).toBe("X");
    expect(sourceForUrl("https://example.com/video")).toBe("example.com");
  });
});

describe("summaryForPreferences", () => {
  it("shows exact streams instead of unrelated default quality and language", () => {
    const prefs = withByPath(clonePrefs(), "video.custom.videoFormat.audioLang", "en");
    expect(summaryForPreferences(prefs, { type: "video", exactFormat: "137+251" })).toBe(
      "Streams 137+251 MP4",
    );
  });

  it("summarizes audio and video settings", () => {
    let prefs = clonePrefs();
    expect(summaryForPreferences(prefs)).toBe("MP3");

    prefs = withByPath(prefs, "audio.custom.postProcessing.audioFormat", "flac");
    expect(summaryForPreferences(prefs)).toBe("FLAC");

    const videoPrefs = withByPath(clonePrefs(), "type", "video");
    expect(summaryForPreferences(videoPrefs)).toBe("Highest MP4");
  });

  it("reflects per-download overrides in the summary", () => {
    const prefs = clonePrefs();
    expect(
      summaryForPreferences(prefs, {
        type: "video",
        videoFormat: "bv[height<=720]+ba/b[height<=720]/best",
        mergeOutputFormat: "mkv",
        audioLang: "ja",
        subtitleMode: "save",
        convertSubs: "srt",
        clipStart: "0:10",
        clipEnd: "0:45",
      }),
    ).toBe("720p MKV · JA · SRT · 00:10-00:45");

    expect(
      summaryForPreferences(withByPath(prefs, "video.custom.videoFormat.audioLang", "en"), {
        type: "video",
        audioLang: null,
      }),
    ).toBe("Highest MP4");

    expect(
      summaryForPreferences(prefs, {
        type: "video",
        videoFormat: "bv[height<=2160]+ba/b[height<=2160]/best",
        mergeOutputFormat: "mkv",
      }),
    ).toBe("2160p MKV");

    expect(
      summaryForPreferences(prefs, {
        type: "video",
        subtitleMode: "embed_save",
        convertSubs: "vtt",
      }),
    ).toBe("Highest MP4 · VTT");
  });
});

describe("downloads state", () => {
  it("keeps the original media type, selected streams and playlist item when retrying", () => {
    const item = makeItem({
      status: "failed",
      mediaType: "video",
      playlistItems: "3",
      overrides: { exactFormat: "18" },
    });
    const request = buildRetryRequest(item, "default");
    expect(request).toEqual({
      url: item.url,
      playlistItems: "3",
      overrides: { type: "video", exactFormat: "18" },
    });
    expect(
      summaryForPreferences({ ...preferences.data, type: "audio" }, request.overrides),
    ).toContain("Streams 18");
    expect(buildRetryRequest(makeItem(), "default").overrides).toEqual({ type: "audio" });
  });

  it("resets stale counters, estimates and stage when moving between playlist entries", () => {
    downloads.add(
      makeItem({
        downloadedBytes: 1000,
        totalBytes: 1000,
        playlistIndex: 1,
        playlistCount: 6,
        duration: 32,
      }),
    );
    downloads.applyStage({ id: "id-1", stage: "Merging streams", percent: 90 });
    downloads.applyStart({ id: "id-1", name: "Track", playlistIndex: 2, playlistCount: 6 });
    const item = downloads.items[0]!;
    expect(item.downloadedBytes).toBe(0);
    expect(item.totalBytes).toBeUndefined();
    expect(item.duration).toBeUndefined();
    expect(item.stagePercent).toBeUndefined();
    expect(item.stageSince).toBeUndefined();

    downloads.applyProgress({ id: "id-1", downloadedBytes: 1000, totalBytesEstimate: 1000 });
    downloads.applyProgress({
      id: "id-1",
      playlistIndex: 5,
      downloadedBytes: 700,
      totalBytesEstimate: 1000,
    });
    expect(item.downloadedBytes).toBe(700);
    downloads.applyComplete({
      id: "id-1",
      name: "Track",
      filePath: "/tmp/t.mp3",
      playlistCount: 3,
    });
    expect(item.playlistIndex).toBeUndefined();
    expect(item.playlistCount).toBe(3);
  });

  it("limits a conflict retry to its source entry even when the start response arrives late", () => {
    const item = makeItem({ playlistItems: "2,4,6" });
    downloads.applyExists({
      id: item.id,
      url: item.url,
      name: "Track",
      filePath: "/tmp/t.mp3",
      playlistItem: 6,
    });
    downloads.add(item);
    expect(downloads.pendingReplaceItem?.playlistItems).toBe("6");
    downloads.applyRetry(downloads.items[0]!, "retry-6", { mediaType: "audio", summary: "MP3" });
    expect(downloads.items[0]?.playlistItems).toBe("6");
  });

  it("clamps progress and resets on stream restart", () => {
    downloads.add(makeItem({ downloadedBytes: 900, totalBytes: 1000 }));

    downloads.applyProgress({ id: "id-1", downloadedBytes: 950, totalBytesEstimate: 1000 });
    expect(downloads.items[0]?.downloadedBytes).toBe(950);
    expect(downloads.items[0]?.totalBytes).toBe(1000);

    // Smaller value for the same stream does not move backwards.
    downloads.applyProgress({ id: "id-1", downloadedBytes: 600, totalBytesEstimate: 1000 });
    expect(downloads.items[0]?.downloadedBytes).toBe(950);

    // New stream (different total, restarted bytes) resets progress.
    downloads.applyProgress({ id: "id-1", downloadedBytes: 100, totalBytesEstimate: 500 });
    expect(downloads.items[0]?.downloadedBytes).toBe(100);
    expect(downloads.items[0]?.totalBytes).toBe(500);
  });

  it("shows active progress when the next track has no size estimate", () => {
    downloads.add(makeItem({ downloadedBytes: 1000, totalBytes: 1000 }));
    downloads.applyProgress({ id: "id-1", downloadedBytes: 1100, speed: 50, eta: 4 });
    const item = downloads.items[0]!;
    expect(item.totalBytes).toBeUndefined();
    expect(item.speed).toBe(50);
    expect(item.eta).toBe(4);
    downloads.applyProgress({ id: "id-1", downloadedBytes: 1300, totalBytesEstimate: 1300 });
    expect(item.totalBytes).toBe(1300);
    expect(item.speed).toBeUndefined();
  });

  it("does not resurrect a cancelled or dismissed job when the RPC returns late", () => {
    downloads.applyInit({ id: "cancel-fast", url: "https://youtu.be/abc" });
    downloads.applyCancel({ id: "cancel-fast", name: "Cancelled" });
    downloads.add(makeItem({ id: "cancel-fast" }));
    downloads.applyError({ id: "dismiss-fast", name: "Unavailable", msg: "Failed" });
    downloads.remove("dismiss-fast");
    downloads.add(makeItem({ id: "dismiss-fast" }));
    expect(downloads.items).toHaveLength(0);
  });

  it("keeps the first terminal result if teardown sends late events", () => {
    downloads.add(makeItem({ id: "terminal-race" }));
    downloads.applyComplete({ id: "terminal-race", name: "Saved", filePath: "/saved.mp4" });
    downloads.applyStart({ id: "terminal-race", name: "stale" });
    downloads.applyCancel({ id: "terminal-race", name: "cancel" });
    expect(downloads.items[0]).toMatchObject({ title: "Saved", status: "done" });
  });

  it("clears the replace prompt when a zero-history retry finishes before the RPC response", () => {
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 0);
    const original = makeItem({ id: "exists-zero", status: "exists" });
    downloads.add(original);
    downloads.applyComplete({ id: "replaced-zero", name: "Saved", filePath: "/saved.mp4" });
    downloads.applyRetry(original, "replaced-zero", { mediaType: "audio", summary: "MP3" });
    expect(downloads.items).toHaveLength(0);
  });

  it("preserves an early error when the UI adds the item afterwards", () => {
    downloads.applyError({ id: "id-9", name: "Invalid URL", msg: "bad url" });
    downloads.add(makeItem({ id: "id-9" }));

    const item = downloads.items.find((entry) => entry.id === "id-9");
    expect(item?.status).toBe("failed");
    expect(item?.error).toBe("bad url");
    expect(item?.url).toBe("https://www.youtube.com/watch?v=abc");
  });

  it("preserves overrides and playlistItems when applyRetry merges an early error", () => {
    const original = makeItem({
      id: "old-id",
      status: "failed",
      playlistItems: "1,3",
      overrides: { type: "video", clipStart: "00:10", clipEnd: "00:20" },
    });
    downloads.add(original);
    downloads.applyError({ id: "new-id", name: "Error", msg: "boom" });
    downloads.applyRetry(original, "new-id", {
      mediaType: "video",
      summary: "Best MP4 · 00:10-00:20",
    });

    const merged = downloads.items.find((entry) => entry.id === "new-id");
    expect(merged?.playlistItems).toBe("1,3");
    expect(merged?.overrides).toEqual({
      type: "video",
      clipStart: "00:10",
      clipEnd: "00:20",
    });
  });

  it("keeps zero-history downloads pruned when the start response arrives late", () => {
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 0);

    downloads.applyError({ id: "zero-history-id", name: "Invalid URL", msg: "bad url" });
    expect(toast.error).toHaveBeenCalledWith("bad url", { richColors: true });
    expect(downloads.items).toHaveLength(0);

    downloads.add(makeItem({ id: "zero-history-id" }));
    expect(downloads.items).toHaveLength(0);
  });

  it("retains an early retry failure when the history limit evicts the original row", () => {
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 1);
    const original = makeItem({
      id: "failed-original",
      status: "failed",
      completedAt: 1,
      playlistItems: "1,3",
      overrides: { type: "video" },
    });
    downloads.add(original);
    downloads.applyError({ id: "failed-retry", name: "Source unavailable", msg: "Offline" });
    expect(downloads.items.map((item) => item.id)).toEqual(["failed-retry"]);

    downloads.applyRetry(original, "failed-retry", { mediaType: "video", summary: "Best MP4" });

    expect(downloads.activeCount).toBe(0);
    expect(downloads.items).toHaveLength(1);
    expect(downloads.items[0]).toMatchObject({
      id: "failed-retry",
      status: "failed",
      title: "Source unavailable",
      error: "Offline",
      url: original.url,
      source: original.source,
      playlistItems: "1,3",
      overrides: original.overrides,
    });
  });

  it("retries every failed download when an early error arrives at the history limit", async () => {
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 2);
    downloads.add(makeItem({ id: "first", status: "failed", completedAt: 20 }));
    downloads.add(makeItem({ id: "second", status: "failed", completedAt: 10 }));
    const failed = downloads.items.slice();
    for (const item of failed) {
      mocks.startDownload.mockImplementationOnce(async () => {
        const id = item.id + "-retry";
        downloads.applyError({ id, name: "Source unavailable", msg: "Offline" });
        return id;
      });
    }

    await downloads.runBatch(failed, (item) => downloads.retry(item));

    expect(downloads.items.map(({ id }) => id)).toEqual(["second-retry", "first-retry"]);
    expect(downloads.items.every((item) => item.error === "Offline")).toBe(true);
  });

  it("restores history limits and unlocks retry if the request is rejected", async () => {
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 1);
    downloads.add(makeItem({ id: "original", status: "failed", completedAt: 10 }));
    const original = downloads.items[0]!;
    mocks.startDownload.mockImplementationOnce(async () => {
      downloads.applyComplete({ id: "other", name: "Done", filePath: "/saved.mp3" });
      throw new Error("Request failed");
    });
    await expect(downloads.retry(original)).rejects.toThrow("Request failed");
    expect(downloads.busyRetryIds.has(original.id)).toBe(false);
    expect(downloads.items.map((item) => item.id)).toEqual(["other"]);
  });

  it("tracks the new download when another job prunes the pending retry", () => {
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 1);
    downloads.add(makeItem({ id: "old-retry", status: "failed", completedAt: 1 }));
    const original = downloads.items[0]!;
    downloads.applyComplete({ id: "other", name: "Finished", filePath: "/tmp/other.mp3" });
    expect(downloads.items.map((item) => item.id)).toEqual(["other"]);

    downloads.applyRetry(original, "pending-retry", { mediaType: "audio", summary: "MP3" });

    expect(downloads.items[0]).toMatchObject({
      id: "pending-retry",
      status: "downloading",
      url: original.url,
    });
  });

  it("retries by swapping in the new id and clearing transient state", () => {
    downloads.add(
      makeItem({ status: "failed", downloadedBytes: 500, error: "boom", thumbnail: "t.png" }),
    );
    downloads.applyRetry(downloads.items[0]!, "id-2", { mediaType: "video", summary: "4K MP4" });

    const item = downloads.items[0];
    expect(item?.id).toBe("id-2");
    expect(item?.status).toBe("downloading");
    expect(item?.downloadedBytes).toBe(0);
    expect(item?.error).toBeUndefined();
    expect(item?.thumbnail).toBeUndefined();
    expect(item?.mediaType).toBe("video");
  });

  it("replaces the old row even when the retry item arrived earlier in the list", () => {
    downloads.add(makeItem({ id: "id-new", url: "", title: "Early Start" }));
    downloads.add(makeItem({ id: "id-old", status: "failed", error: "boom" }));
    downloads.add(makeItem({ id: "id-after", status: "done" }));

    downloads.applyRetry(downloads.items[1]!, "id-new", { mediaType: "video", summary: "4K MP4" });

    expect(downloads.items.map((item) => item.id)).toEqual(["id-after", "id-new"]);
    expect(downloads.items[1]?.url).toBe("https://www.youtube.com/watch?v=abc");
    expect(downloads.items[1]?.title).toBe("Early Start");
    expect(downloads.items[1]?.mediaType).toBe("video");
  });

  it("announces the most recent result when downloads finish out of queue order", () => {
    downloads.add(makeItem({ id: "first", status: "done", completedAt: 30 }));
    downloads.add(makeItem({ id: "second", status: "failed", completedAt: 30 }));
    downloads.add(makeItem({ id: "third", status: "done", completedAt: 10 }));
    expect(downloads.latestResult?.id).toBe("second");
    downloads.remove("second");
    expect(downloads.latestResult?.id).toBe("first");
  });

  it("counts paused as active and clears only completed items", () => {
    downloads.add(makeItem({ id: "a" }));
    downloads.add(makeItem({ id: "b", status: "paused" }));
    downloads.add(makeItem({ id: "c", status: "done" }));
    downloads.add(makeItem({ id: "d", status: "failed" }));

    expect(downloads.activeCount).toBe(2);
    expect(downloads.activeCountExcluding("a")).toBe(1);

    downloads.clearCompleted();
    expect(downloads.items.map((item) => item.id)).toEqual(["d", "b", "a"]);

    downloads.clearFailed();
    expect(downloads.items.map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("handles pause/progress guards, late add preserving live fields, and a failed replacement", () => {
    downloads.add(makeItem({ id: "live-1", downloadedBytes: 50, totalBytes: 100 }));
    downloads.applyProgress({
      id: "live-1",
      downloadedBytes: 80,
      totalBytesEstimate: 100,
      speed: 1000,
      eta: 2,
    });
    downloads.applyPaused({ id: "live-1" });
    expect(downloads.items[0]?.status).toBe("paused");
    expect(downloads.items[0]?.speed).toBeUndefined();
    expect(downloads.items[0]?.eta).toBeUndefined();

    // Progress updates while paused are ignored.
    downloads.applyProgress({ id: "live-1", downloadedBytes: 95, totalBytesEstimate: 100 });
    expect(downloads.items[0]?.downloadedBytes).toBe(80);

    // Late add preserves existing live fields instead of clobbering status/progress.
    downloads.add(makeItem({ id: "live-1", status: "downloading", downloadedBytes: 0 }));
    expect(downloads.items[0]?.status).toBe("paused");
    expect(downloads.items[0]?.downloadedBytes).toBe(80);

    // Prune respects completedAt over insertion order.
    downloads.items.splice(0, downloads.items.length);
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 1);
    downloads.add(makeItem({ id: "old-done", status: "done", completedAt: 100 }));
    downloads.add(makeItem({ id: "new-done", status: "done", completedAt: 200 }));
    expect(downloads.items.map((i) => i.id)).toEqual(["new-done"]);

    // Failed replacement leaves the prior download available.
    preferences.data = withByPath(preferences.data, "downloadHistoryLimit", 10);
    downloads.items.splice(0, downloads.items.length);
    downloads.add(makeItem({ id: "d1", status: "done", filePath: "/tmp/video.mp4" }));
    downloads.add(makeItem({ id: "d2", status: "exists", filePath: "/tmp/video.mp4" }));
    downloads.applyRetry(downloads.items[0]!, "d3", {
      mediaType: "video",
      summary: "Best",
    });
    downloads.applyError({ id: "d3", name: "Video", msg: "Download failed" });
    expect(downloads.items.map((i) => i.id)).toEqual(["d3", "d1"]);
    expect(downloads.items[1]?.status).toBe("done");
  });
});

describe("post-processing stage tracking", () => {
  it("stamps stageSince on new stages and clears it when the stage ends", () => {
    downloads.add(makeItem({ downloadedBytes: 100, totalBytes: 100 }));

    const before = Date.now();
    downloads.applyStage({ id: "id-1", stage: "Converting video" });
    const firstStamp = downloads.items[0]?.stageSince;
    expect(firstStamp).toBeGreaterThanOrEqual(before);

    // Repeat of the same stage keeps the original stamp.
    downloads.applyStage({ id: "id-1", stage: "Converting video" });
    expect(downloads.items[0]?.stageSince).toBe(firstStamp);

    // Clearing the stage clears the stamp.
    downloads.applyStage({ id: "id-1", stage: "" });
    expect(downloads.items[0]?.stage).toBeUndefined();
    expect(downloads.items[0]?.stageSince).toBeUndefined();
  });
});

describe("session persistence", () => {
  const storage = new Map<string, string>();
  const save = vi.fn((key: string, value: string) => {
    storage.set(key, value);
  });

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: save,
      removeItem: (key: string) => {
        storage.delete(key);
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ignores broken and duplicate history rows without losing valid downloads", () => {
    storage.set(
      "grabbr-downloads-v1",
      JSON.stringify([
        null,
        { id: "missing", url: "https://example.org" },
        makeItem({ id: "broken", title: 42 as never }),
        makeItem({ id: "bad-type", mediaType: "other" as never }),
        makeItem({ id: "bad-format", overrides: { audioFormat: 12 as never } }),
        makeItem({ id: "bad-image", thumbnail: {} as never }),
        makeItem({ id: "missing-target", status: "exists", filePath: " " }),
        makeItem({ id: "a", status: "done" }),
        makeItem({ id: "a", status: "waiting" }),
        makeItem({ id: "b", status: "failed" }),
      ]),
    );
    expect(loadPersistedDownloads().map(({ id, status }) => [id, status])).toEqual([
      ["a", "done"],
      ["b", "failed"],
    ]);
  });

  it("restores mid-flight downloads as failed with a retry hint", () => {
    downloads.add(makeItem({ id: "live", status: "downloading", downloadedBytes: 1234 }));
    downloads.add(makeItem({ id: "done", status: "done", filePath: "/tmp/f.mp3" }));

    const restored = loadPersistedDownloads();
    expect(restored).toHaveLength(2);

    const live = restored.find((item) => item.id === "live");
    expect(live?.status).toBe("failed");
    expect(live?.error).toContain("Retry to restart");
    expect(live?.url).toBe("https://www.youtube.com/watch?v=abc");

    const done = restored.find((item) => item.id === "done");
    expect(done?.status).toBe("done");
    expect(done?.filePath).toBe("/tmp/f.mp3");
  });

  it("clears persisted state when items are removed", () => {
    downloads.add(makeItem({ id: "gone" }));
    downloads.remove("gone");
    expect(loadPersistedDownloads()).toEqual([]);
  });

  it("saves a burst of queued downloads in one write, including any early results", async () => {
    await downloads.runBatch(["first", "second", "third"], async (id) => {
      downloads.add(makeItem({ id }));
      if (id === "second") downloads.applyComplete({ id, name: "Clip", filePath: "/tmp/clip" });
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(loadPersistedDownloads().map(({ id, status }) => [id, status])).toEqual([
      ["third", "failed"],
      ["second", "done"],
      ["first", "failed"],
    ]);
  });

  it("checkpoints a slow batch and saves remaining items on close or failure", async () => {
    vi.useFakeTimers();
    try {
      const batch = downloads.runBatch(["slow", "close", "failure"], async (id) => {
        downloads.add(makeItem({ id }));
        if (id === "slow") vi.advanceTimersByTime(100);
        if (id === "close") downloads.flushPendingHistory();
        if (id === "failure") throw new Error("Request failed");
        expect(loadPersistedDownloads()[0]?.id).toBe(id);
      });
      await expect(batch).rejects.toThrow("Request failed");
      expect(loadPersistedDownloads()[0]?.id).toBe("failure");
      downloads.remove("failure");
      expect(loadPersistedDownloads()[0]?.id).toBe("close");
      vi.runAllTimers();
      expect(save).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["waiting", "downloading", "paused"] as const)(
    "keeps an interrupted %s item available for retry when history was full",
    (status) => {
      downloads.add(makeItem({ id: "old", status: "done", completedAt: 100 }));
      downloads.add(makeItem({ id: "interrupted", status, stagePercent: 75 }));

      downloads.items = loadPersistedDownloads();
      downloads.trimHistory(1);

      expect(downloads.items.map((item) => item.id)).toEqual(["interrupted"]);
      expect(downloads.items[0]?.status).toBe("failed");
      expect(downloads.items[0]?.stagePercent).toBeUndefined();
      expect(loadPersistedDownloads()[0]?.id).toBe("interrupted");
    },
  );

  it("handles existing download prompt dismiss, skip, and replace deduplication", () => {
    downloads.add({
      id: "orig-1",
      url: "https://www.youtube.com/watch?v=abc123",
      title: "Sample Video",
      status: "done",
      mediaType: "video",
      source: "YouTube",
      summary: "Best",
      downloadedBytes: 0,
      filePath: "/tmp/dl/Sample_Video.mp4",
      vertical: false,
    });
    downloads.add({
      id: "dup-1",
      url: "https://www.youtube.com/watch?v=abc123",
      title: "Sample",
      status: "downloading",
      mediaType: "video",
      source: "YouTube",
      summary: "Best",
      downloadedBytes: 0,
      vertical: false,
    });

    downloads.applyExists({
      id: "dup-1",
      name: "Sample Video",
      filePath: "/tmp/dl/Sample_Video.mp4",
      url: "https://www.youtube.com/watch?v=abc123",
    });

    expect(downloads.items[0]?.status).toBe("exists");
    expect(downloads.pendingReplaceItem?.id).toBe("dup-1");

    downloads.dismissReplacePrompt("dup-1");
    expect(downloads.pendingReplaceItem).toBeUndefined();
    expect(downloads.items[0]?.status).toBe("exists");

    // Skipping removes the duplicate without adding extra history.
    downloads.skipExisting("dup-1");
    expect(downloads.items.map((item) => item.id)).toEqual(["orig-1"]);

    // Replacing deduplicates the older done entry for the same filePath.
    downloads.add({
      id: "dup-2",
      url: "https://www.youtube.com/watch?v=abc123",
      title: "Sample",
      status: "downloading",
      mediaType: "video",
      source: "YouTube",
      summary: "720p MP4",
      downloadedBytes: 0,
      vertical: false,
    });
    downloads.applyExists({
      id: "dup-2",
      name: "Sample Video",
      filePath: "/tmp/dl/Sample_Video.mp4",
      url: "https://www.youtube.com/watch?v=abc123",
    });
    expect(buildRetryRequest(downloads.items[0]!, "replace")).toMatchObject({
      overwrite: true,
      saveAsPath: "/tmp/dl/Sample_Video.mp4",
    });
    downloads.applyRetry(downloads.items[0]!, "dup-3", {
      mediaType: "video",
      summary: "720p MP4",
    });
    expect(downloads.pendingReplaceItem).toBeUndefined();
    expect(downloads.items.map((i) => i.id)).toEqual(["dup-3", "orig-1"]);
    downloads.applyComplete({
      id: "dup-3",
      name: "Sample Video",
      filePath: "/tmp/dl/Sample_Video.mp4",
    });
    expect(downloads.items.map((i) => i.id)).toEqual(["dup-3"]);
    expect(downloads.items[0]?.status).toBe("done");
  });

  it("keeps an unresolved file conflict actionable after restarting", () => {
    downloads.add(makeItem({ playlistItems: "1-3" }));
    downloads.applyExists({
      id: "id-1",
      name: "Track",
      filePath: "/tmp/track.mp3",
      url: "https://example.org/list",
      playlistItem: 2,
    });
    downloads = new DownloadsState();
    downloads.items = loadPersistedDownloads();
    expect(downloads.hasCompleted).toBe(false);
    expect(downloads.pendingReplaceItem?.id).toBe("id-1");
    expect(buildRetryRequest(downloads.items[0]!, "replace")).toMatchObject({
      url: "https://example.org/list",
      playlistItems: "2",
      overwrite: true,
      saveAsPath: "/tmp/track.mp3",
    });

    downloads.dismissReplacePrompt("id-1");
    downloads = new DownloadsState();
    downloads.items = loadPersistedDownloads();
    expect(downloads.pendingReplaceItem).toBeUndefined();
    expect(downloads.items[0]?.status).toBe("exists");
    downloads.skipExisting("id-1");
    expect(loadPersistedDownloads()).toEqual([]);
  });

  it.each(["replace", "copy"] as const)(
    "can %s a restored conflict without picking a new default folder",
    async (mode) => {
      downloads.add(makeItem({ status: "exists", filePath: "/tmp/clip.mp3" }));
      downloads.items = loadPersistedDownloads();
      await downloads.retry(downloads.items[0]!, mode);
      expect(mocks.selectFolder).not.toHaveBeenCalled();
      expect(mocks.startDownload).toHaveBeenCalledWith({
        url: "https://www.youtube.com/watch?v=abc",
        saveAsPath: "/tmp/clip.mp3",
        ...(mode === "replace" ? { overwrite: true } : {}),
        overrides: { type: "audio" },
      });
    },
  );
});

it("refreshes late encoder results after pending preference writes", async () => {
  const unregister = registerUpdaterListeners();
  try {
    const changed = mocks.on.mock.calls.find(([event]) => event === "encodersChanged")?.[1];
    expect(changed).toBeDefined();
    const pending = Promise.withResolvers<void>();
    mocks.setPreferences.mockReturnValueOnce(pending.promise);
    const encoders = [FFmpegEncoderEnum.CPU, FFmpegEncoderEnum.INTEL];
    mocks.getPreferences.mockResolvedValueOnce({
      ...withByPath(clonePrefs(), "base.filesystem.output", "/new"),
      supportedEncoders: encoders,
    });
    const save = preferences.update("base.filesystem.output", "/new");
    changed!();
    await Promise.resolve();
    expect(mocks.getPreferences).not.toHaveBeenCalled();
    pending.resolve();
    await save;
    await preferences.whenSaved();
    expect(preferences.data.supportedEncoders).toEqual(encoders);
    expect(preferences.data.base.filesystem.output).toBe("/new");
  } finally {
    unregister();
  }
});

describe("ensureOutputDirectory", () => {
  it("waits for pending mode and output changes before deciding to prompt", async () => {
    const pending = preferences.updateMany([
      { key: "downloadMode", value: DownloadModeEnum.SELECT },
      { key: "base.filesystem.output", value: "/new" },
    ]);
    const ready = await ensureOutputDirectory(true);
    expect(await pending).toBe(true);
    expect(ready).toBe(true);
    expect(mocks.selectFolder).not.toHaveBeenCalled();
    expect(preferences.data.base.filesystem.output).toBe("/new");
  });

  it("does not start in a previous folder if saving the new one fails", async () => {
    preferences.data = withByPath(clonePrefs(), "base.filesystem.output", "/old");
    mocks.setPreferences.mockRejectedValueOnce(new Error("disk full"));
    expect(await ensureOutputDirectory(true)).toBe(false);
    expect(preferences.data.base.filesystem.output).toBe("/old");
  });

  it("saves linked settings in one request and rolls them back together", async () => {
    mocks.setPreferences.mockRejectedValueOnce(new Error("disk full"));
    const updates = [
      { key: "base.filesystem.output", value: "/new" },
      { key: "downloadMode", value: DownloadModeEnum.SELECT },
    ] as const;
    expect(await preferences.updateMany(updates)).toBe(false);
    expect(mocks.setPreferences).toHaveBeenCalledTimes(1);
    expect(mocks.setPreferences).toHaveBeenCalledWith(updates);
    expect(preferences.data.base.filesystem.output).toBe("");
    expect(preferences.data.downloadMode).toBe(DownloadModeEnum.ASK);
  });

  it("prompts for a folder in SELECT mode when none is set", async () => {
    preferences.data = clonePrefs();
    preferences.data = withByPath(preferences.data, "downloadMode", DownloadModeEnum.SELECT);
    preferences.data = withByPath(preferences.data, "base.filesystem.output", "");

    await expect(ensureOutputDirectory(true)).resolves.toBe(true);
    expect(mocks.selectFolder).toHaveBeenCalledTimes(1);
    expect(preferences.data.base.filesystem.output).toBe("/tmp/dl");
  });

  it("does not prompt when a fixed folder is already set", async () => {
    preferences.data = clonePrefs();
    preferences.data = withByPath(preferences.data, "downloadMode", DownloadModeEnum.SELECT);
    preferences.data = withByPath(preferences.data, "base.filesystem.output", "/already/set");

    await expect(ensureOutputDirectory(true)).resolves.toBe(true);
    expect(mocks.selectFolder).not.toHaveBeenCalled();
  });

  it("returns false when the folder dialog is cancelled", async () => {
    mocks.selectFolder.mockResolvedValue(null);
    preferences.data = clonePrefs();
    preferences.data = withByPath(preferences.data, "downloadMode", DownloadModeEnum.SELECT);
    preferences.data = withByPath(preferences.data, "base.filesystem.output", "");

    await expect(ensureOutputDirectory(true)).resolves.toBe(false);
  });
});
