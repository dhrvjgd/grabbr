<script lang="ts" module>
  let cachedYtdlpVersion: string | null = null;
  let cachedFfmpegVersion: string | null = null;
  let cachedFfmpegSource: "managed" | "system" | "custom" | null = null;
  let cachedFfmpegPath: string | null = null;
  let cachedFfprobePath: string | null = null;
  let cachedYtDlpSource: "managed" | "system" | null = null;
  let cachedManagedSizeBytes = 0;
</script>

<script lang="ts">
  import type { BinariesStatus, BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
  import { type YtdlpUpdateChannel, YtdlpUpdateChannelEnum } from "@grabbr/shared/ytdlp";
  import { Download, Folder01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
  import { Select, SelectContent, SelectItem, SelectTrigger } from "#lib/components/ui/select";
  import { Spinner } from "#lib/components/ui/spinner";
  import { downloads } from "#lib/downloads.svelte";
  import { formatBytes } from "#lib/format";
  import { preferences } from "#lib/preferences.svelte";
  import { rpc } from "#lib/rpc";
  import {
    applyFetchedBinaryUpdateState,
    getBinaryUpdateStateRevision,
    updateState,
  } from "#lib/update-state.svelte";

  const YTDLP_VERSION_KEY = "ytdlp-version";
  const FFMPEG_VERSION_KEY = "ffmpeg-version";

  let { onBinariesRemoved }: { onBinariesRemoved?: (status: BinariesStatus) => void } = $props();

  const hasActiveDownloads = $derived(
    downloads.items.some(
      (item) =>
        item.status === "downloading" || item.status === "waiting" || item.status === "paused",
    ),
  );
  const ytDlpChecking = $derived(updateState.ytDlp === "checking");
  const ytDlpUpdating = $derived(updateState.ytDlp === "updating");
  const ytDlpChannel = $derived<YtdlpUpdateChannel>(
    preferences.data.base.general.updateChannel ?? YtdlpUpdateChannelEnum.STABLE,
  );
  const ytDlpChannelLabel = $derived(
    ytDlpChannel === YtdlpUpdateChannelEnum.NIGHTLY ? "Nightly" : "Stable",
  );
  const ffmpegUpdating = $derived(updateState.ffmpeg === "updating");
  const ffmpegRemoving = $derived(updateState.ffmpeg === "removing");
  let savingYtDlpChannel = $state(false);
  let pickingExistingFfmpeg = $state(false);
  let removingBinaries = $state(false);
  let checkingAppUpdate = $state(false);
  let confirmRemoveOpen = $state(false);
  let lastPickedFolder = $state<string | undefined>(undefined);
  const anyBusy = $derived(
    savingYtDlpChannel ||
      ytDlpChecking ||
      ytDlpUpdating ||
      ffmpegUpdating ||
      ffmpegRemoving ||
      pickingExistingFfmpeg ||
      removingBinaries,
  );

  let ytdlpVersion = $state(cachedYtdlpVersion ?? localStorage.getItem(YTDLP_VERSION_KEY) ?? "...");
  let ffmpegVersion = $state(
    cachedFfmpegVersion ?? localStorage.getItem(FFMPEG_VERSION_KEY) ?? "...",
  );
  let ffmpegSource = $state<"managed" | "system" | "custom" | null>(cachedFfmpegSource);
  let ffmpegPath = $state<string | null>(cachedFfmpegPath);
  let ffprobePath = $state<string | null>(cachedFfprobePath);
  let ytDlpSource = $state<"managed" | "system" | null>(cachedYtDlpSource);
  let managedSizeBytes = $state(cachedManagedSizeBytes);
  let hdrFilterAvailable = $state<boolean | undefined>(undefined);
  let ffmpegProgress = $state<BinarySetupProgressPayload | null>(null);
  let prevYtDlpState = updateState.ytDlp;
  let prevFfmpegState = updateState.ffmpeg;

  const hasManagedBinaries = $derived(ytDlpSource === "managed" || managedSizeBytes > 0);

  const ffmpegSourceLabel = $derived.by(() => {
    if (ffmpegSource === "system") return "System PATH";
    if (ffmpegSource === "custom") return "Custom";
    if (ffmpegSource === "managed") return "Managed";
    return null;
  });

  const ytDlpDisabledReason = $derived.by(() => {
    if (removingBinaries) return "Removing downloaded yt-dlp...";
    if (ffmpegUpdating || pickingExistingFfmpeg) return "Wait for the FFmpeg change to finish.";
    if (hasActiveDownloads) return "Finish or cancel active downloads to update yt-dlp.";
    return null;
  });

  const ffmpegDisabledReason = $derived.by(() => {
    if (removingBinaries) return "Removing downloaded yt-dlp...";
    if (ytDlpChecking) return "Wait for the yt-dlp update check to finish.";
    if (ytDlpUpdating) return "Wait for the yt-dlp update to finish.";
    if (hasActiveDownloads) return "Finish or cancel active downloads to change FFmpeg location.";
    return null;
  });

  const ffmpegProgressPercent = $derived.by(() => {
    if (!ffmpegProgress || ffmpegProgress.phase !== "downloading") return undefined;
    const { downloadedBytes, totalBytes } = ffmpegProgress;
    if (totalBytes && totalBytes > 0) {
      return Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
    }
    return undefined;
  });

  const ffmpegProgressText = $derived.by(() => {
    if (!ffmpegProgress) return "";
    if (ffmpegProgress.phase === "installing") {
      return ffmpegProgress.message ?? "Installing FFmpeg…";
    }
    const { downloadedBytes, totalBytes } = ffmpegProgress;
    if (totalBytes && totalBytes > 0) {
      return `${ffmpegProgressPercent}% · ${formatBytes(downloadedBytes)} of ${formatBytes(totalBytes)}`;
    }
    return downloadedBytes > 0 ? `${formatBytes(downloadedBytes)} downloaded` : "Downloading…";
  });

  const applyBinariesStatus = (status: BinariesStatus): void => {
    cachedFfmpegVersion = status.ffmpegVersion ?? null;
    ffmpegVersion = status.ffmpegVersion ?? "—";
    if (status.ffmpegVersion) {
      localStorage.setItem(FFMPEG_VERSION_KEY, status.ffmpegVersion);
    } else {
      localStorage.removeItem(FFMPEG_VERSION_KEY);
    }
    cachedYtdlpVersion = status.ytDlpVersion ?? null;
    ytdlpVersion = status.ytDlpVersion ?? "—";
    if (status.ytDlpVersion) {
      localStorage.setItem(YTDLP_VERSION_KEY, status.ytDlpVersion);
    } else {
      localStorage.removeItem(YTDLP_VERSION_KEY);
    }
    cachedFfmpegSource = status.ffmpegSource ?? null;
    ffmpegSource = cachedFfmpegSource;
    cachedFfmpegPath = status.ffmpegPath ?? null;
    ffmpegPath = cachedFfmpegPath;
    cachedFfprobePath = status.ffprobePath ?? null;
    ffprobePath = cachedFfprobePath;
    cachedYtDlpSource = status.ytDlpSource ?? null;
    ytDlpSource = cachedYtDlpSource;
    cachedManagedSizeBytes = status.managedBinariesSizeBytes ?? 0;
    managedSizeBytes = cachedManagedSizeBytes;
    hdrFilterAvailable =
      status.hdrTonemapFilter === undefined ? undefined : status.hdrTonemapFilter === "zscale";
  };

  const resetCaches = (): void => {
    cachedYtdlpVersion = null;
    cachedFfmpegVersion = null;
    cachedFfmpegSource = null;
    cachedFfmpegPath = null;
    cachedFfprobePath = null;
    cachedYtDlpSource = null;
    cachedManagedSizeBytes = 0;
    localStorage.removeItem(YTDLP_VERSION_KEY);
    localStorage.removeItem(FFMPEG_VERSION_KEY);
  };

  const refreshBinariesStatus = async () => {
    try {
      applyBinariesStatus(await rpc.request.getBinariesStatus());
    } catch (error) {
      console.error(error);
    }
  };

  // Sync live update state immediately when Settings opens (avoids race while
  // a startup auto-check is already running).
  onMount(() => {
    const onProgress = (payload: BinarySetupProgressPayload) => {
      if (payload.binary === "ffmpeg") {
        ffmpegProgress = payload;
      }
    };
    const offProgress = rpc.on("binarySetupProgress", onProgress);

    const rev = getBinaryUpdateStateRevision();
    void rpc.request
      .getBinaryUpdateState()
      .then((state) => {
        applyFetchedBinaryUpdateState(state, rev);
      })
      .catch(() => undefined);

    void refreshBinariesStatus();

    return () => {
      offProgress();
    };
  });

  // Refresh displayed versions and sources after a background update finishes.
  $effect(() => {
    const currentYt = updateState.ytDlp;
    if (prevYtDlpState === "updating" && currentYt === "idle") {
      void refreshBinariesStatus();
    }
    prevYtDlpState = currentYt;

    const currentFf = updateState.ffmpeg;
    if (prevFfmpegState !== "idle" && currentFf === "idle") {
      void refreshBinariesStatus();
    }
    prevFfmpegState = currentFf;
  });

  const selectYtDlpChannel = async (value: string) => {
    if (anyBusy || value === ytDlpChannel) return;
    if (value !== YtdlpUpdateChannelEnum.STABLE && value !== YtdlpUpdateChannelEnum.NIGHTLY) return;
    savingYtDlpChannel = true;
    try {
      await preferences.update("base.general.updateChannel", value);
    } finally {
      savingYtDlpChannel = false;
    }
  };

  const updateYtdlp = async () => {
    if (anyBusy || hasActiveDownloads) return;
    confirmRemoveOpen = false;
    try {
      const { version, alreadyLatest } = await rpc.request.ytdlpUpdate();
      cachedYtdlpVersion = version;
      ytdlpVersion = version;
      localStorage.setItem(YTDLP_VERSION_KEY, version);
      await refreshBinariesStatus();

      if (alreadyLatest) {
        toast.info("yt-dlp is already up to date", { id: "ytdlp-update" });
      } else {
        toast.success(`yt-dlp updated to ${version}`, { id: "ytdlp-update" });
      }
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Something went wrong", {
        id: "ytdlp-update",
        richColors: true,
      });
    }
  };

  const downloadFfmpegToFolder = async () => {
    if (anyBusy || hasActiveDownloads) return;
    confirmRemoveOpen = false;

    let targetDir: string | null = null;
    try {
      targetDir = await rpc.request.pickFfmpegInstallDir(
        lastPickedFolder ? { startingFolder: lastPickedFolder } : undefined,
      );
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Something went wrong", {
        id: "ffmpeg-update",
        richColors: true,
      });
      return;
    }

    if (!targetDir) return;
    lastPickedFolder = targetDir;

    ffmpegProgress = null;
    try {
      const { version } = await rpc.request.ffmpegUpdate({ targetDir });
      cachedFfmpegVersion = version;
      ffmpegVersion = version;
      localStorage.setItem(FFMPEG_VERSION_KEY, version);
      await refreshBinariesStatus();
      toast.success(`FFmpeg updated (${version})`, { id: "ffmpeg-update" });
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Something went wrong", {
        id: "ffmpeg-update",
        richColors: true,
      });
    } finally {
      ffmpegProgress = null;
    }
  };

  const checkAppUpdate = async () => {
    if (checkingAppUpdate) return;
    checkingAppUpdate = true;
    try {
      await rpc.request.checkAppUpdate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not check for updates", {
        richColors: true,
      });
    } finally {
      checkingAppUpdate = false;
    }
  };

  const useExistingFfmpeg = async () => {
    if (anyBusy || hasActiveDownloads) return;
    confirmRemoveOpen = false;
    pickingExistingFfmpeg = true;
    try {
      const result = await rpc.request.pickExistingFfmpeg(
        lastPickedFolder ? { startingFolder: lastPickedFolder } : undefined,
      );
      if (result.cancelled) return;
      if (result.status.ffmpegPath) {
        const parent = result.status.ffmpegPath.replace(/[\\/][^\\/]+$/, "");
        if (parent) lastPickedFolder = parent;
      }
      applyBinariesStatus(result.status);
      if (result.error) {
        toast.error(result.error, { id: "ffmpeg-update", richColors: true });
      } else {
        toast.success(
          result.status.ffmpegVersion
            ? `Using FFmpeg (${result.status.ffmpegVersion})`
            : "FFmpeg location updated",
          { id: "ffmpeg-update" },
        );
      }
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Something went wrong", {
        id: "ffmpeg-update",
        richColors: true,
      });
    } finally {
      pickingExistingFfmpeg = false;
    }
  };

  const revealFfmpeg = async (filePath: string) => {
    try {
      await rpc.request.showItemInFolder({ filePath });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not reveal file", {
        richColors: true,
      });
    }
  };

  const removeDownloadedTools = async () => {
    if (anyBusy || hasActiveDownloads || !hasManagedBinaries) return;
    removingBinaries = true;
    try {
      const status = await rpc.request.removeDownloadedBinaries();
      confirmRemoveOpen = false;
      resetCaches();
      applyBinariesStatus(status);
      if (!status.ytDlp) {
        toast.success("Downloaded yt-dlp removed", { id: "binaries-remove" });
      } else {
        toast.success("Downloaded yt-dlp removed. Using system copy.", { id: "binaries-remove" });
      }
      onBinariesRemoved?.(status);
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Something went wrong", {
        id: "binaries-remove",
        richColors: true,
      });
    } finally {
      removingBinaries = false;
    }
  };
</script>

<div class="space-y-4">
  <div class="flex items-center justify-between gap-3">
    <div class="min-w-0">
      <div class="font-medium">Grabbr</div>
      <p class="text-muted-foreground font-mono text-xs">{preferences.data.appVersion}</p>
    </div>
    <Button
      size="sm"
      class="shrink-0"
      onclick={() => void checkAppUpdate()}
      disabled={checkingAppUpdate}
    >
      {#if checkingAppUpdate}
        <Spinner data-icon="inline-start" />
        Checking...
      {:else}
        Check for Updates
      {/if}
    </Button>
  </div>

  <div class="space-y-1.5 border-t pt-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="font-medium">yt-dlp</div>
        <p class="text-muted-foreground font-mono text-xs">{ytdlpVersion}</p>
      </div>
      <div class="flex shrink-0 items-center gap-1.5">
        {#if confirmRemoveOpen}
          <Button
            variant="destructive"
            size="sm"
            onclick={removeDownloadedTools}
            disabled={anyBusy || hasActiveDownloads}
          >
            {#if removingBinaries}
              <Spinner data-icon="inline-start" />
              Removing...
            {:else}
              Confirm
            {/if}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onclick={() => {
              confirmRemoveOpen = false;
            }}
            disabled={removingBinaries}
          >
            Cancel
          </Button>
        {:else}
          <Select
            type="single"
            value={ytDlpChannel}
            disabled={anyBusy || hasActiveDownloads}
            onValueChange={selectYtDlpChannel}
          >
            <SelectTrigger aria-label="yt-dlp update channel" class="h-7 min-w-[92px] text-xs">
              <span data-slot="select-value">{ytDlpChannelLabel}</span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={YtdlpUpdateChannelEnum.STABLE} label="Stable" />
              <SelectItem value={YtdlpUpdateChannelEnum.NIGHTLY} label="Nightly" />
            </SelectContent>
          </Select>
          <Button size="sm" onclick={updateYtdlp} disabled={anyBusy || hasActiveDownloads}>
            {#if ytDlpChecking}
              <Spinner data-icon="inline-start" />
              Checking...
            {:else if ytDlpUpdating}
              <Spinner data-icon="inline-start" />
              Updating...
            {:else}
              Update
            {/if}
          </Button>
          {#if hasManagedBinaries}
            <Button
              variant="outline"
              size="sm"
              title={managedSizeBytes > 0
                ? `Delete local yt-dlp (${formatBytes(managedSizeBytes)}). Shared FFmpeg and system copies aren't touched.`
                : "Delete local yt-dlp. Shared FFmpeg and system copies aren't touched."}
              onclick={() => {
                confirmRemoveOpen = true;
              }}
              disabled={anyBusy || hasActiveDownloads}
            >
              Remove
            </Button>
          {/if}
        {/if}
      </div>
    </div>
    {#if ytDlpDisabledReason}
      <p class="text-muted-foreground text-xs">{ytDlpDisabledReason}</p>
    {/if}
  </div>

  <div class="space-y-2.5 border-t pt-4">
    <div class="font-medium">FFmpeg location</div>
    <ul class="text-muted-foreground ml-5 list-disc space-y-0.5 text-xs">
      <li>Merges and converts audio/video (includes ffprobe)</li>
      <li>Version: <span class="text-foreground font-mono">{ffmpegVersion}</span></li>
      {#if ffmpegSourceLabel}
        <li>Source: <span class="text-foreground">{ffmpegSourceLabel}</span></li>
      {/if}
      {#if hdrFilterAvailable !== undefined}
        <li>
          HDR-to-SDR filter (zscale):
          <span class="text-foreground">{hdrFilterAvailable ? "Available" : "Missing"}</span>
        </li>
      {/if}
    </ul>
    {#if ffmpegPath}
      <div
        class="border-border bg-background/60 flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
      >
        <div class="min-w-0 flex-1 space-y-1">
          <div class="min-w-0">
            <p class="text-muted-foreground text-[10px]">ffmpeg</p>
            <p class="text-foreground truncate font-mono text-[11px]" title={ffmpegPath}>
              {ffmpegPath}
            </p>
          </div>
          {#if ffprobePath}
            <div class="min-w-0">
              <p class="text-muted-foreground text-[10px]">ffprobe</p>
              <p class="text-foreground truncate font-mono text-[11px]" title={ffprobePath}>
                {ffprobePath}
              </p>
            </div>
          {/if}
        </div>
        <Button
          variant="ghost"
          size="sm"
          class="shrink-0"
          onclick={() => void revealFfmpeg(ffmpegPath!)}
        >
          Show
        </Button>
      </div>
    {/if}
    {#if ffmpegUpdating && ffmpegProgressText}
      <div class="space-y-1.5">
        <p class="text-muted-foreground text-xs">{ffmpegProgressText}</p>
        <div
          class="bg-secondary relative h-1.5 w-full overflow-hidden rounded-full"
          role="progressbar"
          aria-label="Updating FFmpeg"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={ffmpegProgressPercent}
        >
          {#if ffmpegProgressPercent !== undefined}
            <div
              class="bg-primary h-full rounded-full transition-all duration-150"
              style="width:{ffmpegProgressPercent}%"
            ></div>
          {:else}
            <div class="bg-primary h-full w-1/3 animate-pulse rounded-full"></div>
          {/if}
        </div>
      </div>
    {:else if ffmpegDisabledReason}
      <p class="text-muted-foreground text-xs">{ffmpegDisabledReason}</p>
    {/if}
    <div class="mt-1 flex flex-wrap items-center gap-2">
      <Button size="sm" onclick={downloadFfmpegToFolder} disabled={anyBusy || hasActiveDownloads}>
        {#if ffmpegUpdating}
          <Spinner data-icon="inline-start" />
          Downloading...
        {:else}
          <HugeiconsIcon icon={Download} data-icon="inline-start" />
          Download to new folder…
        {/if}
      </Button>
      <Button
        variant="outline"
        size="sm"
        onclick={useExistingFfmpeg}
        disabled={anyBusy || hasActiveDownloads}
      >
        {#if pickingExistingFfmpeg}
          <Spinner data-icon="inline-start" />
          Checking…
        {:else}
          <HugeiconsIcon icon={Folder01Icon} data-icon="inline-start" />
          Use existing…
        {/if}
      </Button>
    </div>
    <p class="text-muted-foreground text-[11px] leading-tight">
      Downloading creates an <span class="font-mono">ffmpeg</span> folder inside the location you
      choose. For existing installs, select the <span class="font-mono">ffmpeg</span> executable
      (with <span class="font-mono">ffprobe</span> in the same folder).
    </p>
  </div>
</div>
