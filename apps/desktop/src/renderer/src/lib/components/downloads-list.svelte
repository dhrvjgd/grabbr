<script lang="ts">
  import {
    Alert02Icon,
    Cancel01Icon,
    Copy01Icon,
    Delete02Icon,
    FlimSlateIcon,
    Folder01Icon,
    Link01Icon,
    LinkSquare02Icon,
    MusicNote04Icon,
    RefreshIcon,
  } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { toast } from "svelte-sonner";
  import { SvelteSet } from "svelte/reactivity";

  import { Button } from "#lib/components/ui/button";
  import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuTrigger,
  } from "#lib/components/ui/context-menu";
  import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
  } from "#lib/components/ui/dialog";
  import { Input } from "#lib/components/ui/input";
  import { ScrollArea } from "#lib/components/ui/scroll-area";
  import {
    buildRetryRequest,
    type DownloadItem,
    downloads,
    ensureOutputDirectory,
    summaryForPreferences,
  } from "#lib/downloads.svelte";
  import { formatBytes, formatDuration, formatEta, formatSpeed } from "#lib/format";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";
  import { isAnyBinaryUpdating } from "#lib/update-state.svelte";

  type FilterTab = "all" | "active" | "done" | "failed";

  const brokenThumbs = new SvelteSet<string>();
  const busyRetryIds = new SvelteSet<string>();
  let retryingAll = $state(false);
  let filter = $state<FilterTab>("all");
  let query = $state("");
  let tick = $state(Date.now());

  const showFilters = $derived(downloads.items.length >= 4);
  $effect(() => {
    if (!showFilters) {
      filter = "all";
      query = "";
    }
  });

  $effect(() => {
    const hasLiveStage = downloads.items.some(
      (item) => item.status === "downloading" && item.stage && item.stagePercent === undefined,
    );
    if (!hasLiveStage) return;
    const timer = setInterval(() => {
      tick = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  // Drop orphaned thumbnail error IDs when items are dismissed/cleared.
  $effect(() => {
    const activeIds = new Set(downloads.items.map((item) => item.id));
    for (const id of brokenThumbs) {
      if (!activeIds.has(id)) brokenThumbs.delete(id);
    }
  });

  const filteredItems = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return downloads.items.filter((item) => {
      if (filter === "active") {
        if (
          item.status !== "waiting" &&
          item.status !== "downloading" &&
          item.status !== "paused"
        ) {
          return false;
        }
      } else if (filter === "done" && item.status !== "done") {
        return false;
      } else if (filter === "failed" && item.status !== "failed") {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.url.toLowerCase().includes(q) ||
        (item.filePath?.toLowerCase().includes(q) ?? false) ||
        item.source.toLowerCase().includes(q)
      );
    });
  });

  const progressPercent = (item: DownloadItem): number | undefined =>
    item.stage
      ? item.stagePercent
      : item.totalBytes && item.totalBytes > 0
        ? Math.min(100, Math.round((item.downloadedBytes / item.totalBytes) * 100))
        : undefined;

  const sizeProgress = (item: DownloadItem): string =>
    item.totalBytes
      ? `${formatBytes(item.downloadedBytes)} of ${formatBytes(item.totalBytes)}`
      : item.downloadedBytes > 0
        ? `${formatBytes(item.downloadedBytes)} downloaded`
        : "Starting…";

  const playlistLabel = (item: DownloadItem): string =>
    item.playlistCount && item.playlistCount > 1
      ? item.status !== "done" && item.playlistIndex
        ? `Item ${item.playlistIndex}/${item.playlistCount}`
        : `${item.playlistCount} items`
      : "";

  const metaLine = (item: DownloadItem): string => {
    const pl = playlistLabel(item);
    switch (item.status) {
      case "waiting":
        return ["Waiting", "starts when a slot frees", pl, item.summary]
          .filter(Boolean)
          .join(" · ");
      case "downloading":
        if (item.stage) {
          const elapsed =
            item.stagePercent === undefined && item.stageSince
              ? formatDuration(Math.max(0, Math.floor((tick - item.stageSince) / 1000)))
              : "";
          const showSummary = !item.stage.startsWith("Re-encoding");
          return [
            item.stage,
            pl,
            elapsed ? `${elapsed} elapsed` : "",
            showSummary ? item.summary : "",
          ]
            .filter(Boolean)
            .join(" · ");
        }
        return [
          item.downloadedBytes > 0 || item.totalBytes ? "Downloading" : "",
          pl,
          sizeProgress(item),
          formatSpeed(item.speed),
          formatEta(item.eta),
          item.summary,
        ]
          .filter(Boolean)
          .join(" · ");
      case "paused":
        return ["Paused", pl, sizeProgress(item), item.summary].filter(Boolean).join(" · ");
      case "failed":
        return ["Failed", item.error ?? "Something went wrong"].filter(Boolean).join(" · ");
      case "exists":
        return ["Already exists", item.filePath || item.title].filter(Boolean).join(" · ");
      case "done":
        return item.filePath ? [pl, item.filePath].filter(Boolean).join(" · ") : item.url;
    }
  };

  const ambientBgStyle = (thumbnail?: string): string | undefined => {
    if (!thumbnail) return undefined;
    if (!/^https?:\/\//i.test(thumbnail) && !/^data:image\//i.test(thumbnail)) return undefined;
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

  const copyText = async (text: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied`);
    } catch {
      toast.error(`Failed to copy ${label.toLowerCase()}`);
    }
  };

  const retry = async (item: DownloadItem, mode: "default" | "replace" | "copy" = "default") => {
    if (busyRetryIds.has(item.id) || isAnyBinaryUpdating() || !item.url) return;
    busyRetryIds.add(item.id);
    try {
      if (!(await ensureOutputDirectory(false))) return;
      brokenThumbs.delete(item.id);
      if (!downloads.items.includes(item)) return;
      const request = buildRetryRequest(item, mode);
      const summary = summaryForPreferences(preferences.data, request.overrides);
      const newId = await rpc.request.startDownload(request);
      downloads.applyRetry(item, newId, {
        mediaType: request.overrides.type,
        summary,
      });
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : "Something went wrong",
        { richColors: true },
      );
    } finally {
      busyRetryIds.delete(item.id);
    }
  };

  const retryAllFailed = async () => {
    if (retryingAll) return;
    retryingAll = true;
    try {
      const failed = downloads.items.filter((item) => item.status === "failed" && item.url);
      for (const item of failed) {
        if (downloads.items.includes(item)) await retry(item);
      }
    } finally {
      retryingAll = false;
    }
  };

  const pendingReplace = $derived(downloads.pendingReplaceItem);
  const statusAnnouncement = $derived.by(() => {
    const lastDone = downloads.items.filter((i) => i.status === "done").at(-1);
    const lastFail = downloads.items.filter((i) => i.status === "failed").at(-1);
    if (lastDone && (lastDone.completedAt ?? 0) >= (lastFail?.completedAt ?? 0)) {
      return lastDone.filePath ? `Completed: ${lastDone.title}` : lastDone.title;
    }
    if (lastFail) return `Failed: ${lastFail.title}`;
    return "";
  });
</script>

<div class="sr-only" aria-live="polite" aria-atomic="true">{statusAnnouncement}</div>

{#if downloads.items.length === 0}
  <div
    class="border-border text-muted-foreground flex flex-1 items-center justify-center rounded-xl border border-dashed p-8 text-center text-sm"
  >
    Downloads will appear here
  </div>
{:else}
  <div class="flex min-h-0 flex-1 flex-col gap-2">
    {#if showFilters}
      <div class="flex flex-none flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1">
          {#each ["all", "active", "done", "failed"] as const as tab (tab)}
            <button
              type="button"
              class="rounded-md px-2 py-0.5 text-[11px] font-medium capitalize transition-colors {filter ===
              tab
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'}"
              onclick={() => {
                filter = tab;
              }}
            >
              {tab}
            </button>
          {/each}
        </div>
        <Input
          aria-label="Filter downloads"
          placeholder="Search…"
          class="h-7 w-40 rounded-lg text-[11.5px]"
          bind:value={query}
        />
      </div>
    {/if}
    <ScrollArea type="scroll" class="min-h-0 flex-1" viewportClass="pr-0.5">
      <div class="flex flex-col gap-2.5">
        {#each filteredItems as item (item.id)}
          <ContextMenu>
            <ContextMenuTrigger>
              <article
                data-dl-card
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
                  <p class="dl-meta line-clamp-2" title={metaLine(item)}>{metaLine(item)}</p>
                  {#if item.status === "downloading" || item.status === "paused"}
                    {const pct = $derived(progressPercent(item))}
                    <div
                      class="progress"
                      role="progressbar"
                      aria-label="Download progress for {item.title}"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                    >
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
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={Boolean(
                          item.stage &&
                          /^(Re-encoding|Remuxing to |Converting to )/.test(item.stage),
                        )}
                        onclick={() => runAction(() => rpc.request.pauseDownload({ id: item.id }))}
                      >
                        Pause
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onclick={() => runAction(() => rpc.request.cancelDownload({ id: item.id }))}
                      >
                        Cancel
                      </Button>
                    {:else if item.status === "waiting"}
                      <Button
                        variant="outline"
                        size="sm"
                        onclick={() => runAction(() => rpc.request.cancelDownload({ id: item.id }))}
                      >
                        Remove
                      </Button>
                    {:else if item.status === "paused"}
                      <Button
                        size="sm"
                        onclick={() => runAction(() => rpc.request.resumeDownload({ id: item.id }))}
                      >
                        Resume
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onclick={() => runAction(() => rpc.request.cancelDownload({ id: item.id }))}
                      >
                        Cancel
                      </Button>
                    {:else if item.status === "exists"}
                      <Button
                        size="sm"
                        disabled={!item.url || isAnyBinaryUpdating() || busyRetryIds.has(item.id)}
                        onclick={() => void retry(item, "replace")}
                      >
                        Replace
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!item.url ||
                          !item.filePath ||
                          isAnyBinaryUpdating() ||
                          busyRetryIds.has(item.id)}
                        onclick={() => void retry(item, "copy")}
                      >
                        Keep Both
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busyRetryIds.has(item.id)}
                        onclick={() => downloads.skipExisting(item.id)}
                      >
                        Skip
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!item.filePath}
                        onclick={() =>
                          item.filePath &&
                          runAction(() =>
                            rpc.request.showItemInFolder({ filePath: item.filePath! }),
                          )}
                      >
                        Show in Folder
                      </Button>
                    {:else if item.status === "done"}
                      {#if item.filePath}
                        <Button
                          size="sm"
                          disabled={!item.filePath}
                          onclick={() =>
                            item.filePath &&
                            runAction(() => rpc.request.openFile({ filePath: item.filePath! }))}
                        >
                          Open
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!item.filePath}
                          onclick={() =>
                            item.filePath &&
                            runAction(() =>
                              rpc.request.showItemInFolder({ filePath: item.filePath! }),
                            )}
                        >
                          Show in Folder
                        </Button>
                      {/if}
                      <Button variant="outline" size="sm" onclick={() => downloads.remove(item.id)}>
                        Dismiss
                      </Button>
                    {:else if item.status === "failed"}
                      <Button
                        size="sm"
                        disabled={!item.url || isAnyBinaryUpdating() || busyRetryIds.has(item.id)}
                        onclick={() => void retry(item)}
                      >
                        Retry
                      </Button>
                      {#if item.error}
                        <Button
                          variant="outline"
                          size="sm"
                          onclick={() => void copyText(item.error!, "Error")}
                        >
                          Copy Error
                        </Button>
                      {/if}
                      <Button variant="outline" size="sm" onclick={() => downloads.remove(item.id)}>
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
                      draggable="false"
                      referrerpolicy="no-referrer"
                      onload={(event) => {
                        const img = event.currentTarget;
                        if (
                          img instanceof HTMLImageElement &&
                          img.naturalHeight > img.naturalWidth
                        ) {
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
            </ContextMenuTrigger>
            <ContextMenuContent>
              {#if item.filePath}
                <ContextMenuItem
                  onSelect={() =>
                    void runAction(() => rpc.request.openFile({ filePath: item.filePath! }))}
                >
                  <HugeiconsIcon icon={LinkSquare02Icon} /> Open File
                </ContextMenuItem>
                <ContextMenuItem
                  onSelect={() =>
                    void runAction(() =>
                      rpc.request.showItemInFolder({ filePath: item.filePath! }),
                    )}
                >
                  <HugeiconsIcon icon={Folder01Icon} /> Show in Folder
                </ContextMenuItem>
                <ContextMenuItem onSelect={() => void copyText(item.filePath!, "File path")}>
                  <HugeiconsIcon icon={Copy01Icon} /> Copy File Path
                </ContextMenuItem>
                <ContextMenuSeparator />
              {/if}
              {#if item.url}
                <ContextMenuItem onSelect={() => void copyText(item.url, "URL")}>
                  <HugeiconsIcon icon={Link01Icon} /> Copy URL
                </ContextMenuItem>
              {/if}
              {#if item.error}
                <ContextMenuItem onSelect={() => void copyText(item.error!, "Error")}>
                  <HugeiconsIcon icon={Alert02Icon} /> Copy Error
                </ContextMenuItem>
              {/if}
              {#if item.status === "failed" && item.url}
                <ContextMenuItem onSelect={() => void retry(item)}>
                  <HugeiconsIcon icon={RefreshIcon} /> Retry
                </ContextMenuItem>
              {/if}
              {#if item.status === "done" || item.status === "failed"}
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => downloads.remove(item.id)}>
                  <HugeiconsIcon icon={item.status === "done" ? Cancel01Icon : Delete02Icon} />
                  {item.status === "done" ? "Dismiss" : "Remove"}
                </ContextMenuItem>
              {/if}
            </ContextMenuContent>
          </ContextMenu>
        {:else}
          <p class="text-muted-foreground p-4 text-center text-sm">No matching downloads</p>
        {/each}
      </div>
    </ScrollArea>
    <div class="flex flex-none flex-wrap items-center justify-end gap-2 pt-1.5">
      {#if downloads.hasFailed}
        <Button
          size="sm"
          disabled={retryingAll || isAnyBinaryUpdating()}
          onclick={() => void retryAllFailed()}
        >
          Retry Failed
        </Button>
        <Button variant="outline" size="sm" onclick={() => downloads.clearFailed()}>
          Clear Failed
        </Button>
      {/if}
      <Button
        size="sm"
        disabled={!downloads.hasCompleted}
        onclick={() => downloads.clearCompleted()}
      >
        Clear
      </Button>
    </div>
  </div>
{/if}

{#if pendingReplace}
  <Dialog
    open={true}
    onOpenChange={(next) => {
      if (!next) {
        downloads.dismissReplacePrompt(pendingReplace.id);
      }
    }}
  >
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>File already exists</DialogTitle>
        <DialogDescription class="text-xs leading-tight">
          <span class="text-foreground font-medium">{pendingReplace.title}</span> already exists in this
          folder. Replace it using your current preferences?
        </DialogDescription>
      </DialogHeader>
      {#if pendingReplace.filePath}
        <p
          class="border-border bg-muted/40 text-muted-foreground rounded-lg border px-3 py-2 font-mono text-[11px] break-all"
        >
          {pendingReplace.filePath}
        </p>
      {/if}
      <DialogFooter>
        <Button
          variant="outline"
          disabled={busyRetryIds.has(pendingReplace.id)}
          onclick={() => downloads.skipExisting(pendingReplace.id)}
        >
          Skip
        </Button>
        <Button
          variant="outline"
          disabled={!pendingReplace.url ||
            !pendingReplace.filePath ||
            isAnyBinaryUpdating() ||
            busyRetryIds.has(pendingReplace.id)}
          onclick={() => retry(pendingReplace, "copy")}
        >
          Keep Both
        </Button>
        <Button
          disabled={!pendingReplace.url ||
            isAnyBinaryUpdating() ||
            busyRetryIds.has(pendingReplace.id)}
          onclick={() => retry(pendingReplace, "replace")}
        >
          Replace
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
{/if}

<style>
  .dl-card {
    flex: none;
    position: relative;
    overflow: hidden;
    display: flex;
    gap: 12px;
    border: 1px solid var(--border);
    border-radius: 14px;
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
