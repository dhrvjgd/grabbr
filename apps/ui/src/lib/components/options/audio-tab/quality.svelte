<script lang="ts">
  import { AudioQualityEnum, QLTY_CHNG_AUDIO_FMTS } from "@grabbr/shared/ytdlp";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  import { AUDIO_QUALITIES } from "./constants";

  const audioFormat = $derived(preferences.data.audio.custom.postProcessing.audioFormat);
  const audioQuality = $derived(preferences.data.audio.custom.postProcessing.audioQuality);

  const isBest = $derived(preferences.data.audio.preset === "best");
  const isQualityConfigurable = $derived(QLTY_CHNG_AUDIO_FMTS.includes(audioFormat));
</script>

<div class="space-y-1.5">
  <div class={["space-y-0.5", (isBest || !isQualityConfigurable) && "opacity-50"]}>
    <div class="font-medium">Quality</div>
    <p class="text-muted-foreground text-xs">
      Supported formats: {QLTY_CHNG_AUDIO_FMTS.join(", ").toUpperCase()}
    </p>
  </div>
  <ToggleGroup
    type="single"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={!isQualityConfigurable || isBest}
    value={audioQuality}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update(
        "audio.custom.postProcessing.audioQuality",
        value as AudioQualityEnum,
      );
    }}
  >
    <ToggleGroupItem value="0">Best</ToggleGroupItem>
    {#each AUDIO_QUALITIES as quality (quality.value)}
      <ToggleGroupItem value={quality.value}>
        {quality.name}
      </ToggleGroupItem>
    {/each}
  </ToggleGroup>
</div>
