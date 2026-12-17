<script lang="ts" module>
  let cachedYtdlpVersion: string | null = null;
</script>

<script lang="ts">
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";

  import { Button } from "#lib/components/ui/button";
  import { Spinner } from "#lib/components/ui/spinner";
  import { rpc } from "#lib/rpc";

  const YTDLP_VERSION_KEY = "ytdlp-version";

  let isLoading = $state(false);
  let ytdlpVersion = $state(cachedYtdlpVersion ?? localStorage.getItem(YTDLP_VERSION_KEY) ?? "...");

  onMount(async () => {
    if (cachedYtdlpVersion !== null) return;
    try {
      const version = await rpc.request.ytdlpVersion();
      cachedYtdlpVersion = version;
      ytdlpVersion = version;
      localStorage.setItem(YTDLP_VERSION_KEY, version);
    } catch (error) {
      console.error(error);
    }
  });

  const updateYtdlp = async () => {
    isLoading = true;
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
      isLoading = false;
    }
  };
</script>

<div class="space-y-2">
  <div class="font-medium">yt-dlp</div>
  <ul class="text-muted-foreground ml-5 list-disc space-y-0.5 text-xs">
    <li>Sources: YouTube, Instagram</li>
    <li>Version: <span class="text-foreground font-mono">{ytdlpVersion}</span></li>
  </ul>
  <Button class="mt-1" variant="outline" onclick={updateYtdlp} disabled={isLoading}>
    {#if isLoading}
      <Spinner data-icon="inline-start" />
      Updating...
    {:else}
      Update
    {/if}
  </Button>
</div>
