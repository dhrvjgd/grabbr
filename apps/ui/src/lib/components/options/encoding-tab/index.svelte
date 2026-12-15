<script lang="ts">
  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  import Encoder from "./encoder.svelte";
  import VideoCodec from "./video-codec.svelte";

  const enabled = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs.enabled);
</script>

<div class="space-y-4">
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0 space-y-0.5">
      <div class="font-medium">Encoding</div>
      <p class="text-destructive text-xs leading-relaxed">
        On low-end specs, keep this disabled and use an online converter instead.
      </p>
    </div>
    <Switch
      class="mt-0.5"
      checked={enabled}
      onCheckedChange={(value) => {
        void preferences.update("video.custom.postProcessing.postProcessorArgs.enabled", value);
      }}
    />
  </div>
  <Encoder />
  <VideoCodec />
</div>
