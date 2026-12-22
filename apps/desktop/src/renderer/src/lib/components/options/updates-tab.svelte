<script lang="ts" module>
  let cachedYtdlpVersion: string | null = null;
  let cachedFfmpegVersion: string | null = null;
  let cachedFfmpegSource: "managed" | "system" | null = null;
  let cachedYtDlpSource: "managed" | "system" | null = null;
  let cachedSystemFfmpegAvailable = false;
  let cachedManagedSizeBytes = 0;
</script>

<script lang="ts">
  import type { BinariesStatus, BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
  import { Spinner } from "#lib/components/ui/spinner";
  import { downloads } from "#lib/downloads.svelte";
  import { formatBytes } from "#lib/format";
  import { rpc } from "#lib/rpc";
  import {
    applyFetchedBinaryUpdateState,
    getBinaryUpdateStateRevision,
    setFfmpegUpdateState,
    setYtDlpUpdateState,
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
  const ffmpegUpdating = $derived(updateState.ffmpeg === "updating");
  let switchingToSystem = $state(false);
  let removingBinaries = $state(false);
  let confirmRemoveOpen = $state(false);
  const anyBusy = $derived(
    ytDlpChecking || ytDlpUpdating || ffmpegUpdating || switchingToSystem || removingBinaries,
  );

  let ytdlpVersion = $state(cachedYtdlpVersion ?? localStorage.getItem(YTDLP_VERSION_KEY) ?? "...");
  let ffmpegVersion = $state(
    cachedFfmpegVersion ?? localStorage.getItem(FFMPEG_VERSION_KEY) ?? "...",
  );
  let ffmpegSource = $state<"managed" | "system" | null>(cachedFfmpegSource);
  let ytDlpSource = $state<"managed" | "system" | null>(cachedYtDlpSource);
  let systemFfmpegAvailable = $state(cachedSystemFfmpegAvailable);
  let managedSizeBytes = $state(cachedManagedSizeBytes);
  let ffmpegProgress = $state<BinarySetupProgressPayload | null>(null);
  let prevYtDlpState = $state(updateState.ytDlp);

  const isUsingSystemFfmpeg = $derived(ffmpegSource === "system");
  const hasManagedBinaries = $derived(
    ffmpegSource === "managed" || ytDlpSource === "managed" || managedSizeBytes > 0,
  );

  const ytDlpDisabledReason = $derived.by(() => {
    if (removingBinaries) return "Removing downloaded tools...";
    if (ytDlpChecking) return "Checking for yt-dlp updates...";
    if (ytDlpUpdating) return "Updating yt-dlp...";
    if (ffmpegUpdating || switchingToSystem) return "Wait for the FFmpeg change to finish.";
    if (hasActiveDownloads) return "Finish or cancel active downloads to update yt-dlp.";
    return null;
  });

  const ffmpegDisabledReason = $derived.by(() => {
    if (removingBinaries) return "Removing downloaded tools...";
    if (switchingToSystem) return "Switching to system FFmpeg...";
    if (ffmpegUpdating) return isUsingSystemFfmpeg ? "Downloading FFmpeg..." : "Updating FFmpeg...";
    if (ytDlpChecking) return "Wait for the yt-dlp update check to finish.";
    if (ytDlpUpdating) return "Wait for the yt-dlp update to finish.";
    if (hasActiveDownloads) {
      return isUsingSystemFfmpeg
        ? "Finish or cancel active downloads to download FFmpeg."
        : "Finish or cancel active downloads to update FFmpeg.";
    }
    return null;
  });

  const ffmpegProgressText = $derived.by(() => {
    if (!ffmpegProgress) return "";
    if (ffmpegProgress.phase === "installing") return "Installing FFmpeg...";
    const { downloadedBytes, totalBytes } = ffmpegProgress;
    if (totalBytes && totalBytes > 0) {
      const pct = Math.min(100, Math.round((downloadedBytes / totalBytes) * 100));
      return `${pct}% · ${formatBytes(downloadedBytes)} of ${formatBytes(totalBytes)}`;
    }
    return downloadedBytes > 0 ? `${formatBytes(downloadedBytes)} downloaded` : "Downloading...";
  });

  const applyBinariesStatus = (status: BinariesStatus): void => {
    if (status.ffmpegVersion) {
      cachedFfmpegVersion = status.ffmpegVersion;
      ffmpegVersion = status.ffmpegVersion;
      localStorage.setItem(FFMPEG_VERSION_KEY, status.ffmpegVersion);
    }
    if (status.ytDlpVersion) {
      cachedYtdlpVersion = status.ytDlpVersion;
      ytdlpVersion = status.ytDlpVersion;
      localStorage.setItem(YTDLP_VERSION_KEY, status.ytDlpVersion);
    }
    cachedFfmpegSource = status.ffmpegSource ?? null;
    ffmpegSource = cachedFfmpegSource;
    cachedYtDlpSource = status.ytDlpSource ?? null;
    ytDlpSource = cachedYtDlpSource;
    cachedSystemFfmpegAvailable = Boolean(status.systemFfmpegAvailable);
    systemFfmpegAvailable = cachedSystemFfmpegAvailable;
    cachedManagedSizeBytes = status.managedBinariesSizeBytes ?? 0;
    managedSizeBytes = cachedManagedSizeBytes;
  };

  const resetCaches = (): void => {
    cachedYtdlpVersion = null;
    cachedFfmpegVersion = null;
    cachedFfmpegSource = null;
    cachedYtDlpSource = null;
    cachedSystemFfmpegAvailable = false;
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

    if (cachedYtdlpVersion === null || cachedFfmpegSource === null || cachedYtDlpSource === null) {
      void refreshBinariesStatus();
    }

    return () => {
      offProgress();
    };
  });

  // Refresh displayed versions and sources after a background auto-update finishes.
  $effect(() => {
    const current = updateState.ytDlp;
    if (prevYtDlpState === "updating" && current === "idle") {
      void refreshBinariesStatus();
    }
    prevYtDlpState = current;
  });

  const updateYtdlp = async () => {
    if (anyBusy || hasActiveDownloads) return;
    confirmRemoveOpen = false;
    setYtDlpUpdateState("updating");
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
    } finally {
      if (updateState.ytDlp === "updating") {
        setYtDlpUpdateState("idle");
      }
    }
  };

  const updateFfmpeg = async () => {
    if (anyBusy || hasActiveDownloads) return;
    confirmRemoveOpen = false;
    const wasSystem = isUsingSystemFfmpeg;
    ffmpegProgress = null;
    setFfmpegUpdateState("updating");
    try {
      const { version } = await rpc.request.ffmpegUpdate();
      cachedFfmpegVersion = version;
      ffmpegVersion = version;
      localStorage.setItem(FFMPEG_VERSION_KEY, version);
      await refreshBinariesStatus();
      toast.success(wasSystem ? `FFmpeg ${version} downloaded` : `FFmpeg updated to ${version}`, {
        id: "ffmpeg-update",
      });
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Something went wrong", {
        id: "ffmpeg-update",
        richColors: true,
      });
    } finally {
      ffmpegProgress = null;
      if (updateState.ffmpeg === "updating") {
        setFfmpegUpdateState("idle");
      }
    }
  };

  const switchToSystemFfmpeg = async () => {
    if (anyBusy || hasActiveDownloads || !systemFfmpegAvailable) return;
    confirmRemoveOpen = false;
    switchingToSystem = true;
    try {
      const status = await rpc.request.useSystemFfmpeg();
      applyBinariesStatus(status);
      toast.success(
        status.ffmpegVersion
          ? `Switched to system FFmpeg (${status.ffmpegVersion})`
          : "Switched to system FFmpeg",
        { id: "ffmpeg-update" },
      );
    } catch (error) {
      console.error(error);
      toast.error(error instanceof Error ? error.message : "Something went wrong", {
        id: "ffmpeg-update",
        richColors: true,
      });
    } finally {
      switchingToSystem = false;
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
      if (!status.ffmpeg || !status.ytDlp) {
        toast.success("Downloaded tools removed", { id: "binaries-remove" });
      } else {
        toast.success("Downloaded tools removed. Using system copies.", { id: "binaries-remove" });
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
  <div class="space-y-2">
    <div class="font-medium">yt-dlp</div>
    <ul class="text-muted-foreground ml-5 list-disc space-y-0.5 text-xs">
      <li>Sources: YouTube, Instagram</li>
      <li>Version: <span class="text-foreground font-mono">{ytdlpVersion}</span></li>
    </ul>
    {#if ytDlpDisabledReason}
      <p class="text-muted-foreground text-xs">{ytDlpDisabledReason}</p>
    {/if}
    <Button
      class="mt-1"
      variant="outline"
      onclick={updateYtdlp}
      disabled={anyBusy || hasActiveDownloads}
    >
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
  </div>

  <div class="space-y-2 border-t pt-4">
    <div class="font-medium">FFmpeg</div>
    <ul class="text-muted-foreground ml-5 list-disc space-y-0.5 text-xs">
      <li>Merges and converts audio/video (includes ffprobe)</li>
      <li>Version: <span class="text-foreground font-mono">{ffmpegVersion}</span></li>
      {#if ffmpegSource === "system"}
        <li>Source: <span class="text-foreground">System</span></li>
      {:else if ffmpegSource === "managed"}
        <li>Source: <span class="text-foreground">Grabbr</span></li>
      {/if}
    </ul>
    {#if ffmpegUpdating && ffmpegProgressText}
      <p class="text-muted-foreground text-xs">{ffmpegProgressText}</p>
    {:else if ffmpegDisabledReason}
      <p class="text-muted-foreground text-xs">{ffmpegDisabledReason}</p>
    {:else if isUsingSystemFfmpeg}
      <p class="text-muted-foreground text-xs">
        Using system FFmpeg. Download Grabbr's copy for in-app updates.
      </p>
    {/if}
    <div class="mt-1 flex flex-wrap items-center gap-2">
      <Button variant="outline" onclick={updateFfmpeg} disabled={anyBusy || hasActiveDownloads}>
        {#if ffmpegUpdating}
          <Spinner data-icon="inline-start" />
          {isUsingSystemFfmpeg ? "Downloading..." : "Updating..."}
        {:else if isUsingSystemFfmpeg}
          Download Grabbr Copy
        {:else}
          Update
        {/if}
      </Button>
      {#if ffmpegSource === "managed" && systemFfmpegAvailable}
        <Button
          variant="ghost"
          onclick={switchToSystemFfmpeg}
          disabled={anyBusy || hasActiveDownloads}
        >
          {#if switchingToSystem}
            <Spinner data-icon="inline-start" />
            Switching...
          {:else}
            Use System
          {/if}
        </Button>
      {/if}
    </div>
  </div>

  {#if hasManagedBinaries}
    <div class="space-y-2 border-t pt-4">
      <div class="space-y-0.5">
        <div class="font-medium">Remove Downloaded Tools</div>
        <p class="text-muted-foreground text-xs leading-relaxed">
          Deletes Grabbr's local copies of yt-dlp and FFmpeg{managedSizeBytes > 0
            ? ` (${formatBytes(managedSizeBytes)})`
            : ""}. System copies on PATH aren't touched.
        </p>
      </div>
      {#if confirmRemoveOpen}
        <div class="flex flex-wrap items-center gap-2">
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
              Confirm Remove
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
        </div>
      {:else}
        <Button
          variant="outline"
          onclick={() => {
            confirmRemoveOpen = true;
          }}
          disabled={anyBusy || hasActiveDownloads}
        >
          Remove Tools
        </Button>
      {/if}
    </div>
  {/if}
</div>
