<script lang="ts">
  import { parseCustomYtDlpArgs } from "@grabbr/shared/ytdlp";

  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  import AudioCodec from "./audio-codec.svelte";
  import Encoder from "./encoder.svelte";
  import Preset from "./preset.svelte";
  import Quality from "./quality.svelte";
  import VideoCodec from "./video-codec.svelte";

  const hasCustomArgs = $derived(
    parseCustomYtDlpArgs(preferences.data.base.general.customArgs).length > 0,
  );
  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
  const enabled = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs.enabled);
</script>

<div class="space-y-3">
  {#if hasCustomArgs}
    <p class="text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs">
      Overridden by <span class="text-foreground font-medium">Custom yt-dlp Args</span> in Advanced.
    </p>
  {:else if !isVideoCustom}
    <p class="text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs">
      Encoding applies when Video preset is set to
      <span class="text-foreground font-medium">Custom</span>.
    </p>
  {/if}
  <div class="space-y-3" class:opacity-50={hasCustomArgs} class:pointer-events-none={hasCustomArgs}>
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0 space-y-0.5" class:opacity-50={!isVideoCustom}>
        <div class="text-sm font-medium">Enable</div>
        <p class="text-destructive text-xs leading-relaxed">
          On low-end specs, keep this disabled and use an online converter instead.
        </p>
      </div>
      <Switch
        class="mt-0.5"
        disabled={!isVideoCustom || hasCustomArgs}
        checked={enabled}
        onCheckedChange={(value) => {
          void preferences.update("video.custom.postProcessing.postProcessorArgs.enabled", value);
        }}
      />
    </div>
    <Encoder />
    <VideoCodec />
    <AudioCodec />
    <Preset />
    <Quality />
  </div>
</div>
