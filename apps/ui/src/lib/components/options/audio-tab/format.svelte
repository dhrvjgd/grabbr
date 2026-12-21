<script lang="ts">
  import { AudioFormatEnum } from "@grabbr/shared/ytdlp";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { Tooltip, TooltipContent, TooltipTrigger } from "#lib/components/ui/tooltip";
  import { preferences } from "#lib/preferences.svelte";

  import { AUDIO_FORMATS } from "./constants";

  const audioFormat = $derived(preferences.data.audio.custom.postProcessing.audioFormat);
  const isBest = $derived(preferences.data.audio.preset === "best");
</script>

<div class="space-y-1.5">
  <div class={["font-medium", isBest && "opacity-50"]}>Format</div>
  <ToggleGroup
    type="single"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={isBest}
    value={audioFormat}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update("audio.custom.postProcessing.audioFormat", value as AudioFormatEnum);
    }}
  >
    {#each AUDIO_FORMATS as format (format.value)}
      <Tooltip>
        <TooltipTrigger>
          {#snippet child({ props })}
            {const { tabindex: _tabindex, ...triggerProps } = $derived(props)}
            <span
              {...isBest ? triggerProps : props}
              class={isBest ? "inline-flex cursor-not-allowed" : "inline-flex"}
            >
              <ToggleGroupItem value={format.value} disabled={isBest}>
                {format.name}
              </ToggleGroupItem>
            </span>
          {/snippet}
        </TooltipTrigger>
        <TooltipContent>
          <p class="decoration-muted-foreground mb-1 font-medium underline underline-offset-4">
            {format.fullName}
          </p>
          <p>Quality: {format.quality}</p>
          <p>Size: {format.size}</p>
          <p>Compatibility: {format.compatibility}</p>
        </TooltipContent>
      </Tooltip>
    {/each}
  </ToggleGroup>
</div>
