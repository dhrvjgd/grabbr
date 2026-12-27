<script lang="ts">
  import type { BinariesStatus, DownloadOverrides, MediaProbeResult } from "@grabbr/contracts/rpc";
  import { DEFAULT_MAX_CONCURRENT_DOWNLOADS, MediaTypeEnum } from "@grabbr/shared/preferences";
  import { isPlaylistUrl, isValidUrl, normalizeMediaUrl } from "@grabbr/shared/url";
  import { FilterHorizontalIcon, FlimSlateIcon, MusicNote04Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { ModeWatcher } from "mode-watcher";
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";

  import DownloadOptionsDialog from "#lib/components/download-options-dialog.svelte";
  import DownloadsList from "#lib/components/downloads-list.svelte";
  import InputUrl from "#lib/components/input-url.svelte";
  import OptionsPill, { type PillSection } from "#lib/components/options-pill.svelte";
  import SetupDialog from "#lib/components/setup-dialog.svelte";
  import { Button } from "#lib/components/ui/button";
  import { Toaster } from "#lib/components/ui/sonner";
  import { Spinner } from "#lib/components/ui/spinner";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
  } from "#lib/components/ui/tooltip";
  import {
    downloads,
    ensureOutputDirectory,
    loadPersistedDownloads,
    sourceForUrl,
    summaryForPreferences,
  } from "#lib/downloads.svelte";
  import { registerListeners } from "#lib/listeners";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";
  import {
    applyFetchedBinaryUpdateState,
    getBinaryUpdateStateRevision,
    isAnyBinaryUpdating,
    updatingBinaryLabel,
  } from "#lib/update-state.svelte";

  onMount(() => {
    const preventContextMenu = (event: MouseEvent) => {
      const target = event.target;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      const hasSelection = (window.getSelection()?.toString().length ?? 0) > 0;
      const inCard = target instanceof HTMLElement && target.closest("[data-dl-card]") !== null;
      if (isEditable || hasSelection || inCard) return;
      event.preventDefault();
    };
    document.addEventListener("contextmenu", preventContextMenu);
    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      const target = event.target;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);

      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        document.getElementById("url")?.focus();
        return;
      }
      if (mod && !event.altKey && !event.shiftKey && event.key === ",") {
        event.preventDefault();
        activeSection = "general";
        pillOpenTrigger += 1;
        return;
      }
      if (
        mod &&
        !event.altKey &&
        !event.shiftKey &&
        ["1", "2", "3", "4", "5"].includes(event.key)
      ) {
        event.preventDefault();
        const map: Record<string, PillSection> = {
          "1": "general",
          "2": "audio",
          "3": "video",
          "4": "advanced",
          "5": "updates",
        };
        activeSection = map[event.key]!;
        pillOpenTrigger += 1;
        return;
      }

      if (isAnyBinaryUpdating() || previewLoading || !binariesReady || preferences.loading) return;
      if (downloads.pendingReplaceItem || downloadOptionsProbe) return;
      if (!mod || event.altKey || event.shiftKey || event.key.toLowerCase() !== "v") return;
      if (isEditable) return;
      void (async () => {
        try {
          const text = (await navigator.clipboard.readText()).trim();
          if (text && isValidUrl(text)) submitCandidate(text);
        } catch {
          // Clipboard unavailable; the input's own paste still works.
        }
      })();
    };
    const onDragEnd = () => {
      dragDepth = 0;
      dragActive = false;
    };
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("dragend", onDragEnd);
    const unregisterListeners = registerListeners();
    const rev = getBinaryUpdateStateRevision();
    void rpc.request
      .getBinaryUpdateState()
      .then((state) => {
        applyFetchedBinaryUpdateState(state, rev);
      })
      .catch(() => undefined);
    const restoredItems = loadPersistedDownloads();
    if (restoredItems.length > 0 && downloads.items.length === 0) {
      downloads.items = restoredItems;
    }
    const onOnline = () => {
      isOnline = true;
      toast.success("Back online", { richColors: true });
    };
    const onOffline = () => {
      isOnline = false;
      toast.warning("You're offline", {
        description: "Downloads may fail until the connection returns.",
        richColors: true,
      });
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    if (!isOnline) {
      toast.warning("You're offline", {
        description: "Downloads may fail until the connection returns.",
        richColors: true,
      });
    }
    void preferences.load().then(() => {
      activeSection = preferences.data.type;
      // Never prune persisted history on a failed preference load (default 100 could wipe >100 items).
      if (!preferences.loadFailed) {
        downloads.trimHistory(preferences.data.downloadHistoryLimit);
      }
    });
    void (async () => {
      try {
        const status = await rpc.request.getBinariesStatus();
        initialBinariesStatus = status;
        binariesReady = status.ffmpeg && status.ytDlp;
      } catch (error) {
        binariesCheckError =
          error instanceof Error && error.message
            ? error.message
            : "Could not check installed tools.";
        initialBinariesStatus = { ffmpeg: false, ytDlp: false };
        binariesReady = false;
      } finally {
        binariesChecked = true;
      }
    })();

    return () => {
      document.removeEventListener("contextmenu", preventContextMenu);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      unregisterListeners();
    };
  });

  let url = $state("");
  let binariesReady = $state(false);
  let binariesChecked = $state(false);
  let binariesCheckError = $state("");
  let initialBinariesStatus = $state<BinariesStatus | null>(null);
  let activeSection = $state<PillSection>("audio");
  let pillOpenTrigger = $state(0);
  let dragActive = $state(false);
  let isOnline = $state(typeof navigator === "undefined" ? true : navigator.onLine);
  let submitting = $state(false);
  let previewLoading = $state(false);
  let downloadOptionsProbe = $state<MediaProbeResult | null>(null);
  let dragDepth = 0;

  const INTERNAL_DRAG_MIME = "application/x-grabbr-filename-token";

  const isUrlDrag = (event: DragEvent): boolean => {
    const types = event.dataTransfer?.types;
    if (!types) return false;
    const list = Array.from(types);
    if (list.includes(INTERNAL_DRAG_MIME)) return false;
    return list.some((t) => t === "text/uri-list" || t === "text/plain");
  };

  const submitCandidate = (candidate: string) => {
    if (
      isAnyBinaryUpdating() ||
      previewLoading ||
      !binariesReady ||
      preferences.loading ||
      submitting
    ) {
      return;
    }
    const trimmed = candidate.trim();
    if (!trimmed) return;
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith("#"));
    if (lines.length > 1) {
      const validLines = lines.filter((l) => isValidUrl(l));
      if (validLines.length === 0) {
        toast.warning("No valid URLs found", { richColors: true });
        return;
      }
      void addBatchDownloads(validLines);
      return;
    }
    if (!isValidUrl(trimmed)) {
      toast.warning("Invalid URL", { richColors: true });
      return;
    }
    const normalized = normalizeMediaUrl(trimmed);
    url = normalized;
    void addDownload(normalized);
  };

  const onDragEnter = (event: DragEvent) => {
    event.preventDefault();
    if (isAnyBinaryUpdating() || previewLoading || !isUrlDrag(event)) return;
    dragDepth += 1;
    dragActive = true;
  };

  const onDragLeave = () => {
    dragDepth -= 1;
    if (dragDepth <= 0) {
      dragDepth = 0;
      dragActive = false;
    }
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth = 0;
    dragActive = false;
    if (isAnyBinaryUpdating() || previewLoading || !isUrlDrag(event)) return;
    const transfer = event.dataTransfer;
    const uriList = transfer?.getData("text/uri-list")?.trim();
    const uri = uriList?.split(/\r?\n/).find((line) => line && !line.startsWith("#"));
    const plain = transfer?.getData("text/plain")?.trim();
    submitCandidate(plain || uri || "");
  };

  const startSingleDownload = async (
    rawUrl: string,
    opts?: {
      playlistItems?: string;
      overrides?: DownloadOverrides;
      clearInputIfMatches?: string;
    },
  ) => {
    const normalizedUrl = normalizeMediaUrl(rawUrl);
    const mediaType = opts?.overrides?.type ?? preferences.data.type;
    const summary = summaryForPreferences(preferences.data, opts?.overrides);
    const id = await rpc.request.startDownload({
      url: normalizedUrl,
      ...(opts?.playlistItems ? { playlistItems: opts.playlistItems } : {}),
      ...(opts?.overrides ? { overrides: opts.overrides } : {}),
    });
    downloads.add({
      id,
      url: normalizedUrl,
      title: normalizedUrl,
      status:
        downloads.activeCountExcluding(id) >= DEFAULT_MAX_CONCURRENT_DOWNLOADS
          ? "waiting"
          : "downloading",
      mediaType,
      source: sourceForUrl(normalizedUrl),
      summary,
      downloadedBytes: 0,
      isPlaylist: isPlaylistUrl(normalizedUrl) || undefined,
      ...(opts?.playlistItems ? { playlistItems: opts.playlistItems } : {}),
      ...(opts?.overrides ? { overrides: opts.overrides } : {}),
      vertical: false,
    });
    if (opts?.clearInputIfMatches && url.trim() === opts.clearInputIfMatches) {
      url = "";
    }
  };

  const addBatchDownloads = async (urls: ReadonlyArray<string>) => {
    if (submitting || previewLoading || isAnyBinaryUpdating()) return;
    submitting = true;
    try {
      if (!(await ensureOutputDirectory(true))) return;
      for (const entry of urls) {
        await startSingleDownload(entry);
      }
      toast.success(`Queued ${urls.length} downloads`);
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : "Something went wrong",
        { richColors: true },
      );
    } finally {
      submitting = false;
    }
  };

  const PROBE_CACHE_TTL_MS = 5 * 60 * 1000;
  const PROBE_CACHE_MAX_ENTRIES = 20;
  const probeCache = new Map<string, { result: MediaProbeResult; fetchedAt: number }>();

  const probeCacheKey = (normalizedUrl: string): string =>
    JSON.stringify([
      normalizedUrl,
      preferences.data.base.videoSelection.noPlaylist,
      preferences.data.base.videoSelection.yesPlaylist,
      preferences.data.base.filesystem.noCookies,
      preferences.data.base.filesystem.noCookiesFromBrowser,
      preferences.data.base.general.jsRuntimes,
      preferences.data.base.general.noJsRuntimes,
      preferences.data.base.general.noRemoteComponents,
      preferences.data.base.network,
      preferences.data.base.geoRestriction,
      preferences.data.base.workarounds?.noCheckCertificates,
      preferences.data.base.workarounds?.legacyServerConnect,
      preferences.data.base.workarounds?.preferInsecure,
      preferences.data.base.filesystem.cookies ?? "",
      preferences.data.base.filesystem.cookiesFromBrowser ?? "",
      preferences.data.base.extractor?.playerClient ?? "",
      preferences.data.base.general.remoteComponents ?? "",
    ]);

  const openPreview = async (input?: string) => {
    if (previewLoading || submitting || isAnyBinaryUpdating()) return;
    const rawUrl = (input ?? url).trim();
    if (!isValidUrl(rawUrl)) {
      toast.warning("Invalid URL", { richColors: true });
      return;
    }
    const normalizedUrl = normalizeMediaUrl(rawUrl);
    const cacheKey = probeCacheKey(normalizedUrl);
    const cached = probeCache.get(cacheKey);
    if (cached && Date.now() - cached.fetchedAt < PROBE_CACHE_TTL_MS) {
      downloadOptionsProbe = cached.result;
      return;
    }
    previewLoading = true;
    try {
      const result = await rpc.request.probeUrl({ url: normalizedUrl });
      probeCache.delete(cacheKey);
      probeCache.set(cacheKey, { result, fetchedAt: Date.now() });
      while (probeCache.size > PROBE_CACHE_MAX_ENTRIES) {
        const oldestKey = probeCache.keys().next().value;
        if (oldestKey === undefined) break;
        probeCache.delete(oldestKey);
      }
      downloadOptionsProbe = result;
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : "Could not load options",
        { richColors: true },
      );
    } finally {
      previewLoading = false;
    }
  };

  const confirmConfiguredDownload = async (payload: {
    overrides?: DownloadOverrides;
    playlistItems?: string;
  }) => {
    if (!downloadOptionsProbe || submitting) return;
    const targetUrl = downloadOptionsProbe.url;
    submitting = true;
    try {
      if (!(await ensureOutputDirectory(true))) return;
      await startSingleDownload(targetUrl, {
        playlistItems: payload.playlistItems,
        overrides: payload.overrides,
        clearInputIfMatches: url.trim(),
      });
      downloadOptionsProbe = null;
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : "Something went wrong",
        { richColors: true },
      );
    } finally {
      submitting = false;
    }
  };

  const addDownload = async (input?: string) => {
    if (submitting || previewLoading) return;
    if (isAnyBinaryUpdating()) {
      const label = updatingBinaryLabel();
      toast.info(`${label ?? "A tool"} is updating`, {
        description: "Try again when the update finishes.",
      });
      return;
    }
    const rawInput = (input ?? url).trim();
    if (!isValidUrl(rawInput)) {
      toast.warning("Invalid URL", { richColors: true });
      return;
    }
    submitting = true;
    try {
      if (!isOnline) {
        toast.warning("Offline warning", {
          description: "Your system reports offline; attempting download anyway.",
        });
      }
      if (!(await ensureOutputDirectory(true))) {
        return;
      }
      await startSingleDownload(rawInput, { clearInputIfMatches: rawInput });
    } catch (error) {
      toast.error(
        error instanceof Error && error.message ? error.message : "Something went wrong",
        { richColors: true },
      );
    } finally {
      submitting = false;
    }
  };
</script>

<ModeWatcher defaultMode="dark" />
<Toaster />
{#if preferences.loading || !binariesChecked}
  <div class="flex min-h-dvh flex-col items-center justify-center">
    <Spinner />
  </div>
{:else if !binariesReady}
  <SetupDialog
    initialStatus={initialBinariesStatus}
    initialError={binariesCheckError}
    onReady={() => {
      binariesReady = true;
    }}
  />
{:else}
  <TooltipProvider>
    <div
      class="relative flex h-dvh flex-col"
      role="region"
      aria-label="Download area. Drop a media or playlist link here to download it."
      ondragover={(event) => event.preventDefault()}
      ondragenter={onDragEnter}
      ondragleave={onDragLeave}
      ondrop={onDrop}
    >
      {#if dragActive && !isAnyBinaryUpdating() && !previewLoading}
        <div
          class="pointer-events-none absolute inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[2px]"
        >
          <div
            class="border-foreground/40 text-foreground rounded-2xl border-2 border-dashed bg-white/80 px-6 py-4 text-sm font-medium shadow-xl dark:bg-neutral-900/80"
          >
            Drop a media or playlist link to download
          </div>
        </div>
      {/if}
      <main class="mx-auto flex min-h-0 w-full max-w-[700px] flex-1 flex-col gap-3 px-4 pt-6 pb-2">
        <DownloadsList />
      </main>
      <div class="z-30 flex flex-none justify-center pt-2 pb-[88px]">
        <div class="flex w-full max-w-[700px] flex-col gap-1.5 px-4">
          {#if isAnyBinaryUpdating()}
            <p class="text-muted-foreground text-xs">
              Downloads are paused while {updatingBinaryLabel()} updates.
            </p>
          {/if}
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <InputUrl
                bind:url
                onSubmit={() => {
                  void addDownload();
                }}
                disabled={isAnyBinaryUpdating() || previewLoading}
              />
            </div>
            <ToggleGroup
              type="single"
              spacing={1}
              disabled={isAnyBinaryUpdating() || previewLoading}
              class="h-8 rounded-[12px] border border-black/10 bg-white/80 p-0.5 shadow-sm backdrop-blur-xl dark:border-white/12 dark:bg-neutral-900/75"
              value={preferences.data.type}
              onValueChange={(value) => {
                if (!value) return;
                activeSection = value as PillSection;
                void preferences.update("type", value as MediaTypeEnum);
              }}
            >
              <Tooltip>
                <TooltipTrigger>
                  {#snippet child({ props })}
                    <ToggleGroupItem
                      {...props}
                      value={MediaTypeEnum.AUDIO}
                      aria-label="Audio"
                      class="aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:hover:bg-foreground/90 dark:aria-pressed:bg-foreground dark:aria-pressed:text-background dark:data-[state=on]:bg-foreground dark:data-[state=on]:text-background h-full min-w-7 rounded-[9px] border-0 px-2 hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <HugeiconsIcon icon={MusicNote04Icon} />
                    </ToggleGroupItem>
                  {/snippet}
                </TooltipTrigger>
                <TooltipContent>Audio</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger>
                  {#snippet child({ props })}
                    <ToggleGroupItem
                      {...props}
                      value={MediaTypeEnum.VIDEO}
                      aria-label="Video"
                      class="aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:hover:bg-foreground/90 data-[state=on]:bg-foreground data-[state=on]:text-background data-[state=on]:hover:bg-foreground/90 dark:aria-pressed:bg-foreground dark:aria-pressed:text-background dark:data-[state=on]:bg-foreground dark:data-[state=on]:text-background h-full min-w-7 rounded-[9px] border-0 px-2 hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <HugeiconsIcon icon={FlimSlateIcon} />
                    </ToggleGroupItem>
                  {/snippet}
                </TooltipTrigger>
                <TooltipContent>Video</TooltipContent>
              </Tooltip>
            </ToggleGroup>
            <Tooltip>
              <TooltipTrigger>
                {#snippet child({ props })}
                  <span {...props} class="inline-flex shrink-0">
                    <Button
                      variant="outline"
                      size="icon"
                      aria-label="Download options"
                      disabled={isAnyBinaryUpdating() ||
                        previewLoading ||
                        submitting ||
                        !isValidUrl(url.trim())}
                      onclick={() => void openPreview()}
                      class="size-8 shrink-0 rounded-[12px] border-black/10 bg-white/80 shadow-sm backdrop-blur-xl dark:border-white/12 dark:bg-neutral-900/75"
                    >
                      {#if previewLoading}
                        <Spinner class="size-3.5" />
                      {:else}
                        <HugeiconsIcon icon={FilterHorizontalIcon} size={15} />
                      {/if}
                    </Button>
                  </span>
                {/snippet}
              </TooltipTrigger>
              <TooltipContent>
                {isPlaylistUrl(url.trim())
                  ? "Per-playlist preferences"
                  : "Per-download preferences"}
              </TooltipContent>
            </Tooltip>
            <Button
              disabled={isAnyBinaryUpdating() ||
                previewLoading ||
                submitting ||
                !isValidUrl(url.trim())}
              onclick={() => void addDownload()}
              class="bg-foreground text-background hover:bg-foreground/90 h-8 rounded-[12px] px-3 pt-px text-[13px] leading-none shadow-sm"
            >
              {#if submitting}
                <Spinner class="size-3.5" />
              {:else}
                Download
              {/if}
            </Button>
          </div>
        </div>
      </div>
      <OptionsPill
        bind:activeSection
        openTrigger={pillOpenTrigger}
        onBinariesRemoved={(status) => {
          initialBinariesStatus = status;
          if (!status.ffmpeg || !status.ytDlp) {
            binariesReady = false;
          }
        }}
      />
    </div>
  </TooltipProvider>
{/if}

{#if downloadOptionsProbe}
  <DownloadOptionsDialog
    probe={downloadOptionsProbe}
    {submitting}
    onClose={() => {
      downloadOptionsProbe = null;
    }}
    onConfirm={(payload) => void confirmConfiguredDownload(payload)}
  />
{/if}
