<script lang="ts">
  import type { BinariesStatus, BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
  import { Download, Tick02Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
  import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
  } from "#lib/components/ui/dialog";
  import { Spinner } from "#lib/components/ui/spinner";
  import { formatBytes } from "#lib/format";
  import { rpc } from "#lib/rpc";

  let {
    initialStatus = null,
    onReady,
  }: { initialStatus?: BinariesStatus | null; onReady: () => void } = $props();

  type StepState = "checking" | "missing" | "downloading" | "installing" | "installed" | "error";
  type BinaryProgress = { downloadedBytes: number; totalBytes?: number };

  let open = $state(true);
  let dismissed = $state(false);
  let ffmpegState = $state<StepState>("checking");
  let ytDlpState = $state<StepState>("checking");
  let ffmpegError = $state("");
  let ytDlpError = $state("");
  let ffmpegProgress = $state<BinaryProgress>({ downloadedBytes: 0 });
  let ytDlpProgress = $state<BinaryProgress>({ downloadedBytes: 0 });

  const bothReady = $derived(ffmpegState === "installed" && ytDlpState === "installed");

  const errorMessage = (error: unknown): string =>
    error instanceof Error ? error.message : "Something went wrong";

  const progressPercent = (p: BinaryProgress): number | undefined =>
    p.totalBytes && p.totalBytes > 0
      ? Math.min(100, Math.round((p.downloadedBytes / p.totalBytes) * 100))
      : undefined;

  const downloadProgressText = (p: BinaryProgress): string => {
    const pct = progressPercent(p);
    if (pct !== undefined && p.totalBytes) {
      return `${pct}% · ${formatBytes(p.downloadedBytes)} of ${formatBytes(p.totalBytes)}`;
    }
    return p.downloadedBytes > 0 ? `${formatBytes(p.downloadedBytes)} downloaded` : "Downloading…";
  };

  onMount(() => {
    const onSetupProgress = (payload: BinarySetupProgressPayload) => {
      if (payload.binary === "ffmpeg") {
        if (ffmpegState === "downloading" || ffmpegState === "installing") {
          ffmpegState = payload.phase;
          ffmpegProgress = {
            downloadedBytes: payload.downloadedBytes,
            totalBytes: payload.totalBytes,
          };
        }
      } else if (ytDlpState === "downloading" || ytDlpState === "installing") {
        ytDlpState = payload.phase;
        ytDlpProgress = {
          downloadedBytes: payload.downloadedBytes,
          totalBytes: payload.totalBytes,
        };
      }
    };

    rpc.addMessageListener("binarySetupProgress", onSetupProgress);

    if (initialStatus) {
      ffmpegState = initialStatus.ffmpeg ? "installed" : "missing";
      ytDlpState = initialStatus.ytDlp ? "installed" : "missing";
    } else {
      void (async () => {
        try {
          const status = await rpc.request.getBinariesStatus();
          ffmpegState = status.ffmpeg ? "installed" : "missing";
          ytDlpState = status.ytDlp ? "installed" : "missing";
        } catch {
          ffmpegState = "missing";
          ytDlpState = "missing";
        }
      })();
    }

    return () => {
      rpc.removeMessageListener("binarySetupProgress", onSetupProgress);
    };
  });

  const setupFfmpeg = async () => {
    ffmpegState = "downloading";
    ffmpegError = "";
    ffmpegProgress = { downloadedBytes: 0 };
    try {
      await rpc.request.setupFfmpeg();
      ffmpegState = "installed";
      toast.success("FFmpeg installed");
    } catch (error) {
      ffmpegState = "error";
      ffmpegError = errorMessage(error);
    }
  };

  const setupYtDlp = async () => {
    ytDlpState = "downloading";
    ytDlpError = "";
    ytDlpProgress = { downloadedBytes: 0 };
    try {
      await rpc.request.setupYtdlp();
      ytDlpState = "installed";
      toast.success("yt-dlp installed");
    } catch (error) {
      ytDlpState = "error";
      ytDlpError = errorMessage(error);
    }
  };
</script>

{#snippet binaryRow(
  title: string,
  subtitle: string,
  state: StepState,
  progress: BinaryProgress,
  error: string,
  actionLabel: string,
  onSetup: () => Promise<void>,
)}
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0 flex-1">
      <div class="font-medium">{title}</div>
      <p class="text-muted-foreground text-xs">{subtitle}</p>
      {#if state === "checking"}
        <p class="text-muted-foreground mt-1 inline-flex items-center gap-1.5 text-xs">
          <Spinner class="size-3.5" /> Checking…
        </p>
      {:else if state === "downloading"}
        {@const pct = progressPercent(progress)}
        <p class="text-muted-foreground mt-1 text-xs">{downloadProgressText(progress)}</p>
        <div class="setup-progress">
          {#if pct !== undefined}
            <div style="width:{pct}%"></div>
          {:else}
            <div class="setup-progress-indeterminate"></div>
          {/if}
        </div>
      {:else if state === "installing"}
        <p class="text-muted-foreground mt-1 text-xs">Installing…</p>
      {:else if state === "installed"}
        <p class="text-muted-foreground mt-1 inline-flex items-center gap-1.5 text-xs">
          <HugeiconsIcon icon={Tick02Icon} class="size-3.5" /> Installed
        </p>
      {:else if state === "error"}
        <p class="text-destructive mt-1 text-xs break-words">{error}</p>
      {:else}
        <p class="text-muted-foreground mt-1 text-xs">Not installed</p>
      {/if}
    </div>
    {#if state === "installed"}
      <Button size="sm" class="min-w-[134px]" disabled>
        <HugeiconsIcon icon={Tick02Icon} /> Installed
      </Button>
    {:else if state === "downloading"}
      <Button size="sm" class="min-w-[134px]" disabled>
        <Spinner /> Downloading...
      </Button>
    {:else if state === "installing"}
      <Button size="sm" class="min-w-[134px]" disabled>
        <Spinner /> Installing...
      </Button>
    {:else}
      <Button
        size="sm"
        class="min-w-[134px]"
        onclick={() => void onSetup()}
        disabled={state === "checking"}
      >
        <HugeiconsIcon icon={Download} />
        {state === "error" ? "Retry" : actionLabel}
      </Button>
    {/if}
  </div>
{/snippet}

{#if dismissed}
  <div class="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
    <p class="text-sm font-medium">Setup required</p>
    <p class="text-muted-foreground max-w-sm text-xs leading-relaxed">
      Grabbr needs FFmpeg and yt-dlp before it can download. Close this window to quit, or finish
      setup now.
    </p>
    <Button
      variant="outline"
      onclick={() => {
        dismissed = false;
        open = true;
      }}
    >
      Open setup
    </Button>
  </div>
{:else}
  <Dialog
    bind:open
    onOpenChange={(next) => {
      if (!next) dismissed = true;
    }}
  >
    <DialogContent class="sm:max-w-md" showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Welcome to Grabbr</DialogTitle>
        <DialogDescription class="text-xs leading-relaxed">
          Grabbr needs two free tools installed before you can download anything. Each is downloaded
          once and stored locally on this device.
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-4">
        {@render binaryRow(
          "FFmpeg",
          "Merges and converts audio/video. Includes ffprobe.",
          ffmpegState,
          ffmpegProgress,
          ffmpegError,
          "Setup FFmpeg",
          setupFfmpeg,
        )}

        {@render binaryRow(
          "yt-dlp",
          "Fetches media from YouTube and Instagram.",
          ytDlpState,
          ytDlpProgress,
          ytDlpError,
          "Setup yt-dlp",
          setupYtDlp,
        )}
      </div>

      <Button class="w-full" disabled={!bothReady} onclick={onReady}>Continue to Grabbr</Button>
    </DialogContent>
  </Dialog>
{/if}

<style>
  .setup-progress {
    position: relative;
    height: 5px;
    border-radius: 999px;
    background: rgb(0 0 0 / 0.1);
    padding-inline: 1px;
    margin-top: 6px;
    overflow: hidden;
  }
  :global(.dark) .setup-progress {
    background: rgb(255 255 255 / 0.12);
  }
  .setup-progress > div {
    height: 100%;
    background: rgb(0 0 0 / 0.75);
    border-radius: 999px;
    transition: width 0.2s ease;
  }
  :global(.dark) .setup-progress > div {
    background: rgb(255 255 255 / 0.92);
  }
  .setup-progress > div.setup-progress-indeterminate {
    width: 35%;
    animation: setup-indeterminate 1.4s ease-in-out infinite;
  }
  @keyframes setup-indeterminate {
    0% {
      transform: translateX(-110%);
    }
    100% {
      transform: translateX(300%);
    }
  }
</style>
