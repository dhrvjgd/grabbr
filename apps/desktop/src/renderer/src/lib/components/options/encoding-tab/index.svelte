<script lang="ts">
  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  import AudioCodec from "./audio-codec.svelte";
  import Encoder from "./encoder.svelte";
  import Quality from "./quality.svelte";
  import VideoCodec from "./video-codec.svelte";

  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(ppArgs.enabled);
  const keepHdr = $derived(ppArgs.keepHdr ?? true);
</script>

<div class="space-y-3">
  <div class="flex items-center justify-between gap-4">
    <div class="text-sm font-medium">Enable</div>
    <Switch
      aria-label="Enable re-encoding"
      checked={enabled}
      onCheckedChange={(value) => {
        void preferences.update("video.custom.postProcessing.postProcessorArgs.enabled", value);
      }}
    />
  </div>
  <Encoder />
  <VideoCodec />
  <AudioCodec />
  <Quality />
  <div class="flex items-start justify-between gap-4">
    <div class={["min-w-0", !enabled && "opacity-50"]}>
      <div class="text-sm font-medium">Keep HDR</div>
      <p class="text-muted-foreground text-xs leading-tight">
        Preserve HDR colors if available. Turn off to convert to SDR.
      </p>
    </div>
    <Switch
      aria-label="Keep HDR"
      class="mt-0.5"
      disabled={!enabled}
      checked={keepHdr}
      onCheckedChange={(value) => {
        void preferences.update("video.custom.postProcessing.postProcessorArgs.keepHdr", value);
      }}
    />
  </div>
</div>
