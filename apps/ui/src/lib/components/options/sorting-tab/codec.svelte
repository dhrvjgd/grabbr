<script lang="ts">
  import { VideoCodecEnum } from "@grabbr/shared/ytdlp";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const CODECS = [
    { value: VideoCodecEnum.H264, name: "H264" },
    { value: VideoCodecEnum.H265, name: "H265" },
  ] as const;

  const formatSort = $derived(preferences.data.video.custom.videoFormat.formatSort);
</script>

<div class="space-y-1.5">
  <div class="font-medium" class:opacity-50={!formatSort.enabled}>Codec</div>
  <ToggleGroup
    type="single"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={!formatSort.enabled}
    value={formatSort.vcodec}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update(
        "video.custom.videoFormat.formatSort.vcodec",
        value as VideoCodecEnum,
      );
    }}
  >
    {#each CODECS as codec (codec.value)}
      <ToggleGroupItem value={codec.value}>
        {codec.name}
      </ToggleGroupItem>
    {/each}
  </ToggleGroup>
</div>
