<script lang="ts" module>
  let cachedYtdlpVersion: string | null = null;
  let cachedFfmpegVersion: string | null = null;
</script>

<script lang="ts">
  import type { BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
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

  const hasActiveDownloads = $derived(
    downloads.items.some(
      (item) =>
        item.status === "downloading" || item.status === "waiting" || item.status === "paused",
    ),
  );
  const ytDlpChecking = $derived(updateState.ytDlp === "checking");
  const ytDlpUpdating = $derived(updateState.ytDlp === "updating");
  const ffmpegUpdating = $derived(updateState.ffmpeg === "updating");
  const anyBusy = $derived(ytDlpChecking || ytDlpUpdating || ffmpegUpdating);

  const ytDlpDisabledReason = $derived.by(() => {
    if (ytDlpChecking) return "Checking for yt-dlp updates...";
    if (ytDlpUpdating) return "Updating yt-dlp...";
    if (ffmpegUpdating) return "Wait for the FFmpeg update to finish.";
    if (hasActiveDownloads) return "Finish or cancel active downloads to update yt-dlp.";
    return null;
  });

  const ffmpegDisabledReason = $derived.by(() => {
    if (ffmpegUpdating) return "Updating FFmpeg...";
    if (ytDlpChecking) return "Wait for the yt-dlp update check to finish.";
    if (ytDlpUpdating) return "Wait for the yt-dlp update to finish.";
    if (hasActiveDownloads) return "Finish or cancel active downloads to update FFmpeg.";
    return null;
  });

  let ytdlpVersion = $state(cachedYtdlpVersion ?? localStorage.getItem(YTDLP_VERSION_KEY) ?? "...");
  let ffmpegVersion = $state(
    cachedFfmpegVersion ?? localStorage.getItem(FFMPEG_VERSION_KEY) ?? "...",
  );
  let ffmpegProgress = $state<BinarySetupProgressPayload | null>(null);
  let prevYtDlpState = $state(updateState.ytDlp);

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

  const refreshYtDlpVersion = async () => {
    try {
      const version = await rpc.request.ytdlpVersion();
      cachedYtdlpVersion = version;
      ytdlpVersion = version;
      localStorage.setItem(YTDLP_VERSION_KEY, version);
    } catch (error) {
      console.error(error);
    }
  };

  const refreshFfmpegVersion = async () => {
    try {
      const version = await rpc.request.ffmpegVersion();
      cachedFfmpegVersion = version;
      ffmpegVersion = version;
      localStorage.setItem(FFMPEG_VERSION_KEY, version);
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
    rpc.addMessageListener("binarySetupProgress", onProgress);

    const rev = getBinaryUpdateStateRevision();
    void rpc.request
      .getBinaryUpdateState()
      .then((state) => {
        applyFetchedBinaryUpdateState(state, rev);
      })
      .catch(() => undefined);

    if (cachedYtdlpVersion === null) void refreshYtDlpVersion();
    if (cachedFfmpegVersion === null) void refreshFfmpegVersion();

    return () => {
      rpc.removeMessageListener("binarySetupProgress", onProgress);
    };
  });

  // Refresh displayed yt-dlp version after a background auto-update finishes.
  $effect(() => {
    const current = updateState.ytDlp;
    if (prevYtDlpState === "updating" && current === "idle") {
      void refreshYtDlpVersion();
    }
    prevYtDlpState = current;
  });

  const updateYtdlp = async () => {
    if (anyBusy || hasActiveDownloads) return;
    setYtDlpUpdateState("updating");
    try {
      const { version, alreadyLatest } = await rpc.request.ytdlpUpdate();
      cachedYtdlpVersion = version;
      ytdlpVersion = version;
      localStorage.setItem(YTDLP_VERSION_KEY, version);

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
    ffmpegProgress = null;
    setFfmpegUpdateState("updating");
    try {
      const { version } = await rpc.request.ffmpegUpdate();
      cachedFfmpegVersion = version;
      ffmpegVersion = version;
      localStorage.setItem(FFMPEG_VERSION_KEY, version);
      toast.success(`FFmpeg updated to ${version}`, { id: "ffmpeg-update" });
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
    </ul>
    {#if ffmpegUpdating && ffmpegProgressText}
      <p class="text-muted-foreground text-xs">{ffmpegProgressText}</p>
    {:else if ffmpegDisabledReason}
      <p class="text-muted-foreground text-xs">{ffmpegDisabledReason}</p>
    {/if}
    <Button
      class="mt-1"
      variant="outline"
      onclick={updateFfmpeg}
      disabled={anyBusy || hasActiveDownloads}
    >
      {#if ffmpegUpdating}
        <Spinner data-icon="inline-start" />
        Updating...
      {:else}
        Update
      {/if}
    </Button>
  </div>
</div>
