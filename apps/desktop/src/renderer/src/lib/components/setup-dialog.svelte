<script lang="ts">
  import type { BinariesStatus, BinarySetupProgressPayload } from "@grabbr/contracts/rpc";
  import { Download, Folder01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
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
    initialError = "",
    onReady,
  }: {
    initialStatus?: BinariesStatus | null;
    initialError?: string;
    onReady: () => void;
  } = $props();

  type StepState =
    "checking" | "missing" | "outdated" | "downloading" | "installing" | "installed" | "error";
  type BinaryProgress = { downloadedBytes: number; totalBytes?: number; message?: string };

  let open = $state(true);
  let dismissed = $state(false);
  let ffmpegState = $state<StepState>("checking");
  let ytDlpState = $state<StepState>("checking");
  let ffmpegVersion = $state<string | undefined>(undefined);
  let ytDlpVersion = $state<string | undefined>(undefined);
  let ffmpegMinVersion = $state<string | undefined>(undefined);
  let ytDlpMinVersion = $state<string | undefined>(undefined);
  let ffmpegPath = $state<string | undefined>(undefined);
  let lastPickedFolder = $state<string | undefined>(undefined);
  let pickingExistingFfmpeg = $state(false);
  let ffmpegError = $state("");
  let prevInitialError = "";
  let ytDlpError = $state("");

  $effect(() => {
    if (initialError && initialError !== prevInitialError) {
      prevInitialError = initialError;
      ffmpegError = initialError;
    }
  });
  let ffmpegProgress = $state<BinaryProgress>({ downloadedBytes: 0 });
  let ytDlpProgress = $state<BinaryProgress>({ downloadedBytes: 0 });

  const bothReady = $derived(ffmpegState === "installed" && ytDlpState === "installed");
  const hasOutdated = $derived(ffmpegState === "outdated" || ytDlpState === "outdated");
  const ffmpegBusy = $derived(
    ffmpegState === "checking" ||
      ffmpegState === "downloading" ||
      ffmpegState === "installing" ||
      pickingExistingFfmpeg,
  );
  const ytDlpBusy = $derived(
    ytDlpState === "checking" || ytDlpState === "downloading" || ytDlpState === "installing",
  );
  const dismissBlocked = $derived(
    ffmpegState === "downloading" ||
      ffmpegState === "installing" ||
      pickingExistingFfmpeg ||
      ytDlpState === "downloading" ||
      ytDlpState === "installing",
  );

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

  const applyStatus = (status: BinariesStatus): void => {
    ffmpegVersion = status.ffmpegVersion;
    ytDlpVersion = status.ytDlpVersion;
    ffmpegMinVersion = status.ffmpegMinVersion;
    ytDlpMinVersion = status.ytDlpMinVersion;
    ffmpegPath = status.ffmpegPath;
    ffmpegState = status.ffmpeg ? "installed" : status.ffmpegOutdated ? "outdated" : "missing";
    ytDlpState = status.ytDlp ? "installed" : status.ytDlpOutdated ? "outdated" : "missing";
  };

  onMount(() => {
    const onSetupProgress = (payload: BinarySetupProgressPayload) => {
      if (payload.binary === "ffmpeg") {
        if (ffmpegState === "downloading" || ffmpegState === "installing") {
          ffmpegState = payload.phase;
          ffmpegProgress = {
            downloadedBytes: payload.downloadedBytes,
            totalBytes: payload.totalBytes,
            message: payload.message,
          };
        }
      } else if (ytDlpState === "downloading" || ytDlpState === "installing") {
        ytDlpState = payload.phase;
        ytDlpProgress = {
          downloadedBytes: payload.downloadedBytes,
          totalBytes: payload.totalBytes,
          message: payload.message,
        };
      }
    };

    const offSetupProgress = rpc.on("binarySetupProgress", onSetupProgress);

    if (initialStatus && !initialError) {
      applyStatus(initialStatus);
    } else if (initialError) {
      ffmpegState = "error";
      ytDlpState = "missing";
    } else {
      void (async () => {
        try {
          applyStatus(await rpc.request.getBinariesStatus());
        } catch (error) {
          ffmpegError = errorMessage(error);
          ffmpegState = "error";
          ytDlpState = "missing";
        }
      })();
    }

    return () => {
      offSetupProgress();
    };
  });

  const setupFfmpeg = async () => {
    if (ffmpegBusy) return;
    ffmpegError = "";

    let targetDir: string | null = null;
    try {
      targetDir = await rpc.request.pickFfmpegInstallDir(
        lastPickedFolder ? { startingFolder: lastPickedFolder } : undefined,
      );
    } catch (error) {
      ffmpegState = "error";
      ffmpegError = errorMessage(error);
      return;
    }
    if (!targetDir) return;
    lastPickedFolder = targetDir;

    ffmpegState = "downloading";
    ffmpegProgress = { downloadedBytes: 0 };
    try {
      await rpc.request.setupFfmpeg({ targetDir });
      const status = await rpc.request.getBinariesStatus();
      applyStatus(status);
      if (status.ffmpeg) {
        toast.success("FFmpeg installed");
      } else {
        ffmpegState = "error";
        ffmpegError = "FFmpeg finished installing, but verification failed.";
      }
    } catch (error) {
      ffmpegState = "error";
      ffmpegError = errorMessage(error);
    }
  };

  const useExistingFfmpeg = async () => {
    if (ffmpegBusy) return;
    pickingExistingFfmpeg = true;
    ffmpegError = "";
    try {
      const result = await rpc.request.pickExistingFfmpeg(
        lastPickedFolder ? { startingFolder: lastPickedFolder } : undefined,
      );
      if (result.cancelled) return;
      if (result.status.ffmpegPath) {
        const parent = result.status.ffmpegPath.replace(/[\\/][^\\/]+$/, "");
        if (parent) lastPickedFolder = parent;
      }
      applyStatus(result.status);
      if (result.error) {
        ffmpegError = result.error;
        if (!result.status.ffmpeg) {
          ffmpegState = "error";
        }
      } else if (result.status.ffmpeg) {
        toast.success("FFmpeg configured");
      }
    } catch (error) {
      ffmpegState = "error";
      ffmpegError = errorMessage(error);
    } finally {
      pickingExistingFfmpeg = false;
    }
  };

  const setupYtDlp = async () => {
    if (ytDlpBusy) return;
    ytDlpState = "downloading";
    ytDlpError = "";
    ytDlpProgress = { downloadedBytes: 0 };
    try {
      await rpc.request.setupYtdlp();
      const status = await rpc.request.getBinariesStatus();
      applyStatus(status);
      if (status.ytDlp) {
        toast.success("yt-dlp installed");
      } else {
        ytDlpState = "error";
        ytDlpError = "yt-dlp finished installing, but verification failed.";
      }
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
  installedVersion: string | undefined,
  minVersion: string | undefined,
  progress: BinaryProgress,
  error: string,
  setupLabel: string,
  updateLabel: string,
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
        {const pct = $derived(progressPercent(progress))}
        <p class="text-muted-foreground mt-1 text-xs">{downloadProgressText(progress)}</p>
        <div
          class="setup-progress"
          role="progressbar"
          aria-label="Downloading {title}"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          {#if pct !== undefined}
            <div style="width:{pct}%"></div>
          {:else}
            <div class="setup-progress-indeterminate"></div>
          {/if}
        </div>
      {:else if state === "installing"}
        <p class="text-muted-foreground mt-1 text-xs">{progress.message ?? "Installing…"}</p>
        <div
          class="setup-progress"
          role="progressbar"
          aria-label="Installing {title}"
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div class="setup-progress-indeterminate"></div>
        </div>
      {:else if state === "installed"}
        <p class="text-muted-foreground mt-1 inline-flex items-center gap-1.5 text-xs">
          <HugeiconsIcon icon={Tick02Icon} class="size-3.5" /> Installed
        </p>
      {:else if state === "outdated"}
        <p class="mt-1 text-xs text-amber-600 dark:text-amber-400">
          Update required{installedVersion ? ` (have ${installedVersion}` : ""}{minVersion
            ? `${installedVersion ? ", " : " ("}need ${minVersion}+)`
            : installedVersion
              ? ")"
              : ""}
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
        {state === "error" ? "Retry" : state === "outdated" ? updateLabel : setupLabel}
      </Button>
    {/if}
  </div>
{/snippet}

{#if dismissed}
  <div class="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
    <p class="text-sm font-medium">{hasOutdated ? "Update required" : "Setup required"}</p>
    <p class="text-muted-foreground max-w-sm text-xs leading-tight">
      Grabbr needs up-to-date FFmpeg and yt-dlp binaries before it can download. Close this window
      to quit, or finish setup now.
    </p>
    <Button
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
      if (!next && !dismissBlocked) {
        dismissed = true;
      } else if (!next && dismissBlocked) {
        open = true;
      }
    }}
  >
    <DialogContent
      class="sm:max-w-md"
      showCloseButton={false}
      interactOutsideBehavior="ignore"
      onEscapeKeydown={(e) => {
        if (dismissBlocked) e.preventDefault();
      }}
    >
      <DialogHeader>
        <DialogTitle>{hasOutdated ? "Update required" : "Welcome to Grabbr"}</DialogTitle>
        <DialogDescription class="text-xs leading-tight">
          {#if hasOutdated}
            This version of Grabbr requires newer FFmpeg or yt-dlp binaries before you can continue.
          {:else}
            Grabbr needs FFmpeg and yt-dlp before you can download anything. Download FFmpeg to any
            shared folder you choose, or point to an existing copy.
          {/if}
        </DialogDescription>
      </DialogHeader>

      <div class="space-y-4">
        <div class="space-y-2.5">
          <div class="flex items-start justify-between gap-4">
            <div class="min-w-0 flex-1">
              <div class="font-medium">FFmpeg</div>
              <p class="text-muted-foreground text-xs">
                Merges and converts audio/video. Includes ffprobe.
              </p>
              {#if ffmpegState === "checking"}
                <p class="text-muted-foreground mt-1 inline-flex items-center gap-1.5 text-xs">
                  <Spinner class="size-3.5" /> Checking…
                </p>
              {:else if ffmpegState === "downloading"}
                {const pct = $derived(progressPercent(ffmpegProgress))}
                <p class="text-muted-foreground mt-1 text-xs">
                  {downloadProgressText(ffmpegProgress)}
                </p>
                <div class="setup-progress">
                  {#if pct !== undefined}
                    <div style="width:{pct}%"></div>
                  {:else}
                    <div class="setup-progress-indeterminate"></div>
                  {/if}
                </div>
              {:else if ffmpegState === "installing"}
                <p class="text-muted-foreground mt-1 text-xs">
                  {ffmpegProgress.message ?? "Installing…"}
                </p>
                <div
                  class="setup-progress"
                  role="progressbar"
                  aria-label="Installing FFmpeg"
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div class="setup-progress-indeterminate"></div>
                </div>
              {:else if ffmpegState === "installed"}
                <p class="text-muted-foreground mt-1 inline-flex items-center gap-1.5 text-xs">
                  <HugeiconsIcon icon={Tick02Icon} class="size-3.5" /> Installed
                </p>
                {#if ffmpegPath}
                  <p
                    class="text-muted-foreground mt-1 truncate font-mono text-[11px]"
                    title={ffmpegPath}
                  >
                    {ffmpegPath}
                  </p>
                {/if}
              {:else if ffmpegState === "outdated"}
                <p class="mt-1 text-xs text-amber-600 dark:text-amber-400">
                  Update required{ffmpegVersion ? ` (have ${ffmpegVersion}` : ""}{ffmpegMinVersion
                    ? `${ffmpegVersion ? ", " : " ("}need ${ffmpegMinVersion}+)`
                    : ffmpegVersion
                      ? ")"
                      : ""}
                </p>
              {:else if ffmpegState === "error"}
                <p class="text-destructive mt-1 text-xs break-words">{ffmpegError}</p>
              {:else}
                <p class="text-muted-foreground mt-1 text-xs">Not installed</p>
              {/if}
            </div>
            {#if ffmpegState === "installed"}
              <Button size="sm" class="min-w-[134px]" disabled>
                <HugeiconsIcon icon={Tick02Icon} /> Installed
              </Button>
            {/if}
          </div>

          {#if ffmpegState !== "installed"}
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button
                size="sm"
                class="w-full"
                onclick={() => void setupFfmpeg()}
                disabled={ffmpegBusy}
              >
                {#if ffmpegState === "downloading"}
                  <Spinner /> Downloading...
                {:else if ffmpegState === "installing"}
                  <Spinner /> Installing...
                {:else}
                  <HugeiconsIcon icon={Download} />
                  {ffmpegState === "error"
                    ? "Retry download"
                    : ffmpegState === "outdated"
                      ? "Update FFmpeg"
                      : "Download FFmpeg"}
                {/if}
              </Button>
              <Button
                variant="outline"
                size="sm"
                class="w-full"
                onclick={() => void useExistingFfmpeg()}
                disabled={ffmpegBusy}
              >
                {#if pickingExistingFfmpeg}
                  <Spinner /> Checking…
                {:else}
                  <HugeiconsIcon icon={Folder01Icon} />
                  Use existing…
                {/if}
              </Button>
            </div>
            <p class="text-muted-foreground text-[11px] leading-tight">
              Download creates an <span class="font-mono">ffmpeg</span> folder in the location you
              choose. For existing installs, select the <span class="font-mono">ffmpeg</span>
              executable (with <span class="font-mono">ffprobe</span> in the same folder).
            </p>
          {/if}
        </div>

        {@render binaryRow(
          "yt-dlp",
          "Fetches videos, audio, and playlists from any supported link.",
          ytDlpState,
          ytDlpVersion,
          ytDlpMinVersion,
          ytDlpProgress,
          ytDlpError,
          "Setup yt-dlp",
          "Update yt-dlp",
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
