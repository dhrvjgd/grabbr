<script lang="ts">
  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  import AudioCodec from "./audio-codec.svelte";
  import Encoder from "./encoder.svelte";
  import Quality from "./quality.svelte";
  import VideoCodec from "./video-codec.svelte";

  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(ppArgs.enabled);
  const keepHdr = $derived(ppArgs.keepHdr ?? true);
</script>

<div class="space-y-3">
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0 space-y-0.5">
      <div class="text-sm font-medium">Enable</div>
      <p class="text-destructive text-xs leading-relaxed">
        On low-end specs, keep this disabled and use an online converter instead.
      </p>
    </div>
    <Switch
      class="mt-0.5"
      disabled={!isVideoCustom}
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
    <div class={["min-w-0 space-y-0.5", (!isVideoCustom || !enabled) && "opacity-50"]}>
      <div class="text-sm font-medium">Keep HDR</div>
      <p class="text-muted-foreground text-xs leading-relaxed">
        Preserve HDR colors if available. Turn off to convert to SDR.
      </p>
    </div>
    <Switch
      class="mt-0.5"
      disabled={!isVideoCustom || !enabled}
      checked={keepHdr}
      onCheckedChange={(value) => {
        void preferences.update("video.custom.postProcessing.postProcessorArgs.keepHdr", value);
      }}
    />
  </div>
</div>
