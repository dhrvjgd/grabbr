<script lang="ts">
  import { FlimSlateIcon, MusicNote04Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { toast } from "svelte-sonner";
  import { SvelteSet } from "svelte/reactivity";

  import { Button } from "#lib/components/ui/button";
  import {
    type DownloadItem,
    downloads,
    ensureOutputDirectory,
    summaryForPreferences,
  } from "#lib/downloads.svelte";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";

  const brokenThumbs = new SvelteSet<string>();
  const canPause = typeof navigator === "undefined" || !/windows/i.test(navigator.userAgent);

  const formatBytes = (bytes: number): string => {
    if (bytes < 1000) return `${bytes} B`;
    if (bytes < 1e6) return `${(bytes / 1e3).toFixed(1)} KB`;
    if (bytes < 1e9) return `${(bytes / 1e6).toFixed(1)} MB`;
    return `${(bytes / 1e9).toFixed(2)} GB`;
  };

  const formatSpeed = (speed?: number): string => {
    if (speed === undefined) return "";
    return speed >= 1e6
      ? `${(speed / 1e6).toFixed(1)} MB/s`
      : speed >= 1e3
        ? `${Math.round(speed / 1e3)} KB/s`
        : `${Math.round(speed)} B/s`;
  };

  const formatEta = (eta?: number): string => {
    if (eta === undefined) return "";
    const seconds = Math.round(eta);
    if (seconds < 60) return `${seconds}s left`;
    if (seconds < 3600) {
      return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s left`;
    }
    const hours = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    return `${hours}h ${String(mins).padStart(2, "0")}m left`;
  };

  const formatDuration = (duration?: number): string => {
    if (!duration) return "";
    const hours = Math.floor(duration / 3600);
    const minutes = Math.floor((duration % 3600) / 60);
    const seconds = Math.floor(duration % 60);
    return hours > 0
      ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
      : `${minutes}:${String(seconds).padStart(2, "0")}`;
  };

  const progressPercent = (item: DownloadItem): number | undefined =>
    item.stage
      ? undefined
      : item.totalBytes && item.totalBytes > 0
        ? Math.min(100, Math.round((item.downloadedBytes / item.totalBytes) * 100))
        : undefined;

  const sizeProgress = (item: DownloadItem): string =>
    item.totalBytes
      ? `${formatBytes(item.downloadedBytes)} of ${formatBytes(item.totalBytes)}`
      : item.downloadedBytes > 0
        ? `${formatBytes(item.downloadedBytes)} downloaded`
        : "Starting…";

  const metaLine = (item: DownloadItem): string => {
    switch (item.status) {
      case "waiting":
        return ["Waiting", "starts when a slot frees", item.summary].filter(Boolean).join(" · ");
      case "downloading":
        if (item.stage) {
          return [item.stage, item.totalBytes ? formatBytes(item.totalBytes) : "", item.summary]
            .filter(Boolean)
            .join(" · ");
        }
        return [
          item.downloadedBytes > 0 || item.totalBytes ? "Downloading" : "",
          sizeProgress(item),
          formatSpeed(item.speed),
          formatEta(item.eta),
          item.summary,
        ]
          .filter(Boolean)
          .join(" · ");
      case "paused":
        return ["Paused", sizeProgress(item), item.summary].filter(Boolean).join(" · ");
      case "failed":
        return ["Failed", item.error ?? "Something went wrong"].filter(Boolean).join(" · ");
      case "done":
        return item.filePath || item.title;
    }
  };

  const ambientBgStyle = (thumbnail?: string): string | undefined => {
    if (!thumbnail) return undefined;
    const escaped = thumbnail.replace(/["\\]/g, "\\$&");
    return `--amb:url("${escaped}")`;
  };

  const runAction = async (action: () => Promise<unknown>): Promise<void> => {
    try {
      await action();
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : "Something went wrong",
        {
          richColors: true,
        },
      );
    }
  };

  const copyError = async (item: DownloadItem): Promise<void> => {
    const text = item.error ?? "Something went wrong";
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Error copied");
    } catch {
      toast.error("Failed to copy error");
    }
  };

  const retry = (item: DownloadItem) =>
    runAction(async () => {
      if (!item.url) return;
      if (!(await ensureOutputDirectory(false))) {
        return;
      }
      brokenThumbs.delete(item.id);
      const mediaType = preferences.data.type;
      const summary = summaryForPreferences(preferences.data);
      const newId = await rpc.request.startDownload({ url: item.url });
      downloads.applyRetry(item.id, newId, { mediaType, summary });
    });
</script>

{#if downloads.items.length === 0}
  <div
    class="border-border text-muted-foreground flex flex-1 items-center justify-center rounded-xl border border-dashed p-8 text-center text-sm"
  >
    Downloads you add will appear here
  </div>
{:else}
  <div class="flex min-h-0 flex-1 flex-col">
    <div class="flex min-h-0 flex-col gap-2.5 overflow-y-auto pr-0.5">
      {#each downloads.items as item (item.id)}
        <article
          class="dl-card {item.status === 'failed' ? 'failed' : ''}"
          style={ambientBgStyle(brokenThumbs.has(item.id) ? undefined : item.thumbnail)}
        >
          <div class="dl-content">
            <div class="flex items-center justify-between gap-2">
              <h3 class="min-w-0 truncate text-[13px] font-medium">{item.title}</h3>
              <span class="badge"
                >{item.source} · {item.summary === "Custom Args"
                  ? "Custom"
                  : item.mediaType === "audio"
                    ? "Audio"
                    : "Video"}</span
              >
            </div>
            <p class="dl-meta">{metaLine(item)}</p>
            {#if item.status === "downloading" || item.status === "paused"}
              {@const pct = progressPercent(item)}
              <div class="progress">
                {#if pct !== undefined}
                  <div style="width:{pct}%"></div>
                {:else if item.status === "downloading"}
                  <div class="progress-indeterminate"></div>
                {:else}
                  <div style="width:0%"></div>
                {/if}
              </div>
            {/if}
            <div class="dl-actions">
              {#if item.status === "downloading"}
                {#if canPause}
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-[26px] px-2.5 text-[11.5px]"
                    onclick={() => runAction(() => rpc.request.pauseDownload({ id: item.id }))}
                  >
                    Pause
                  </Button>
                {/if}
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  onclick={() => runAction(() => rpc.request.cancelDownload({ id: item.id }))}
                >
                  Cancel
                </Button>
              {:else if item.status === "waiting"}
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  onclick={() => runAction(() => rpc.request.cancelDownload({ id: item.id }))}
                >
                  Remove
                </Button>
              {:else if item.status === "paused"}
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  onclick={() => runAction(() => rpc.request.resumeDownload({ id: item.id }))}
                >
                  Resume
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  onclick={() => runAction(() => rpc.request.cancelDownload({ id: item.id }))}
                >
                  Cancel
                </Button>
              {:else if item.status === "done"}
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  disabled={!item.filePath}
                  onclick={() =>
                    item.filePath &&
                    runAction(() => rpc.request.showItemInFolder({ filePath: item.filePath! }))}
                >
                  Show in Folder
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  onclick={() => downloads.remove(item.id)}
                >
                  Dismiss
                </Button>
              {:else if item.status === "failed"}
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  disabled={!item.url}
                  onclick={() => retry(item)}
                >
                  Retry
                </Button>
                {#if item.error}
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-[26px] px-2.5 text-[11.5px]"
                    onclick={() => void copyError(item)}
                  >
                    Copy Error
                  </Button>
                {/if}
                <Button
                  variant="outline"
                  size="sm"
                  class="h-[26px] px-2.5 text-[11.5px]"
                  onclick={() => downloads.remove(item.id)}
                >
                  Remove
                </Button>
              {/if}
            </div>
          </div>
          <div class="thumb {item.vertical ? 'thumb-vertical' : ''}">
            {#if item.thumbnail && !brokenThumbs.has(item.id)}
              <img
                src={item.thumbnail}
                alt=""
                referrerpolicy="no-referrer"
                onload={(event) => {
                  const img = event.currentTarget;
                  if (img instanceof HTMLImageElement && img.naturalHeight > img.naturalWidth) {
                    downloads.markVertical(item.id);
                  }
                }}
                onerror={() => {
                  brokenThumbs.add(item.id);
                }}
              />
            {:else}
              <div class="thumb-placeholder">
                <HugeiconsIcon
                  icon={item.mediaType === "audio" ? MusicNote04Icon : FlimSlateIcon}
                  class="size-5"
                />
              </div>
            {/if}
            {#if item.duration}
              <span class="dur">{formatDuration(item.duration)}</span>
            {/if}
          </div>
        </article>
      {/each}
    </div>
    <div class="flex flex-none justify-end pt-2.5">
      <Button
        variant="outline"
        size="sm"
        class="h-[26px] px-2.5 text-[11.5px]"
        disabled={!downloads.hasCompleted}
        onclick={() => downloads.clearCompleted()}
      >
        Clear Completed
      </Button>
    </div>
  </div>
{/if}

<style>
  .dl-card {
    flex: none;
    position: relative;
    overflow: hidden;
    display: flex;
    gap: 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 10px 12px;
    background: rgb(0 0 0 / 0.025);
    backdrop-filter: blur(12px) saturate(1.25);
    -webkit-backdrop-filter: blur(12px) saturate(1.25);
    font-size: 12px;
  }
  :global(.dark) .dl-card {
    background: rgb(255 255 255 / 0.05);
  }
  .dl-card::before {
    content: "";
    position: absolute;
    inset: -24px;
    z-index: 0;
    pointer-events: none;
    background: var(--amb, none);
    background-size: cover;
    background-position: center;
    filter: blur(10px) saturate(1.3);
    opacity: 0.22;
    -webkit-mask-image: linear-gradient(to right, transparent 0%, black 35%);
    mask-image: linear-gradient(to right, transparent 0%, black 35%);
  }
  :global(.dark) .dl-card::before {
    opacity: 0.55;
  }
  .dl-card::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 0;
    pointer-events: none;
    background: linear-gradient(
      90deg,
      rgb(255 255 255 / 0.85),
      rgb(255 255 255 / 0.65) 55%,
      rgb(255 255 255 / 0.35)
    );
  }
  :global(.dark) .dl-card::after {
    background: linear-gradient(90deg, rgb(0 0 0 / 0.52), rgb(0 0 0 / 0.26) 55%, rgb(0 0 0 / 0.12));
  }
  .dl-card.failed::after {
    background:
      linear-gradient(90deg, rgb(220 38 38 / 0.14), rgb(220 38 38 / 0.06) 30%, transparent 45%),
      linear-gradient(
        90deg,
        rgb(255 255 255 / 0.85),
        rgb(255 255 255 / 0.65) 55%,
        rgb(255 255 255 / 0.35)
      );
  }
  :global(.dark) .dl-card.failed::after {
    background:
      linear-gradient(90deg, rgb(64 8 8 / 0.72), rgb(42 6 6 / 0.45) 24%, transparent 40%),
      linear-gradient(90deg, rgb(0 0 0 / 0.52), rgb(0 0 0 / 0.26) 55%, rgb(0 0 0 / 0.12));
  }
  .dl-card > * {
    position: relative;
    z-index: 1;
  }
  .dl-content {
    flex: 0 0 75%;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .badge {
    height: 18px;
    display: inline-flex;
    align-items: center;
    flex: none;
    font-size: 10.5px;
    padding: 0 6px;
    border-radius: 6px;
    border: 1px solid var(--border);
    color: var(--muted-foreground);
  }
  .dl-meta {
    font-size: 12px;
    color: var(--muted-foreground);
    margin-top: 2px;
    overflow-wrap: anywhere;
  }
  .progress {
    position: relative;
    height: 5px;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.1);
    padding-inline: 1px;
    margin-top: 9px;
    overflow: hidden;
  }
  :global(.dark) .progress {
    background: rgb(255 255 255 / 0.12);
  }
  .progress > div {
    height: 100%;
    background: rgb(0 0 0 / 0.75);
    border-radius: 999px;
    transition: width 0.3s ease;
  }
  :global(.dark) .progress > div {
    background: rgb(255 255 255 / 0.92);
  }
  .progress > div.progress-indeterminate {
    width: 35%;
    animation: dl-indeterminate 1.4s ease-in-out infinite;
  }
  @keyframes dl-indeterminate {
    0% {
      transform: translateX(-110%);
    }
    100% {
      transform: translateX(300%);
    }
  }
  .dl-actions {
    display: flex;
    gap: 6px;
    margin-top: 9px;
    flex-wrap: wrap;
  }
  .thumb {
    flex: 0 0 calc(25% - 12px);
    align-self: stretch;
    position: relative;
    overflow: hidden;
    border-radius: 8px;
    border: 1px solid var(--border);
    min-height: 64px;
    background: rgb(0 0 0 / 0.04);
  }
  :global(.dark) .thumb {
    border-color: rgb(255 255 255 / 0.14);
    background: rgb(255 255 255 / 0.04);
  }
  .thumb-placeholder {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: var(--muted-foreground);
    opacity: 0.45;
  }
  .thumb img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .thumb-vertical::before {
    content: "";
    position: absolute;
    inset: -12px;
    background: var(--amb);
    background-size: cover;
    background-position: center;
    filter: blur(14px) brightness(0.65);
  }
  .thumb-vertical img {
    width: auto;
    margin: auto;
    object-fit: contain;
    z-index: 1;
  }
  .thumb .dur {
    position: absolute;
    right: 6px;
    bottom: 6px;
    z-index: 2;
    background: rgb(0 0 0 / 0.75);
    color: #fff;
    font-size: 10px;
    font-weight: 600;
    padding: 1px 5px;
    border-radius: 4px;
  }
</style>
