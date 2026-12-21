<script lang="ts">
  import { THUMB_EMBED_AUDIO_FMTS } from "@grabbr/shared/ytdlp";

  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  const postProcessing = $derived(preferences.data.audio.custom.postProcessing);
  const isBest = $derived(preferences.data.audio.preset === "best");
  const isThumbnailConfigurable = $derived(
    THUMB_EMBED_AUDIO_FMTS.includes(postProcessing.audioFormat),
  );
</script>

<div
  class={[
    "flex items-start justify-between gap-4",
    (isBest || !isThumbnailConfigurable) && "opacity-50",
  ]}
>
  <div class="min-w-0 space-y-0.5">
    <div class="font-medium">Embed Thumbnail</div>
    <p class="text-muted-foreground text-xs">
      Supported formats: {THUMB_EMBED_AUDIO_FMTS.join(", ").toUpperCase()}
    </p>
  </div>
  <Switch
    class="mt-0.5"
    checked={postProcessing.embedThumbnail}
    onCheckedChange={(value) => {
      void preferences.update("audio.custom.postProcessing.embedThumbnail", value);
    }}
    disabled={isBest || !isThumbnailConfigurable}
  />
</div>
<div class={["flex items-start justify-between gap-4", isBest && "opacity-50"]}>
  <div class="min-w-0 space-y-0.5">
    <div class="font-medium">Embed Chapters</div>
    <p class="text-muted-foreground text-xs">Adds the audio&apos;s timestamped sections</p>
  </div>
  <Switch
    class="mt-0.5"
    checked={postProcessing.embedChapters}
    onCheckedChange={(value) => {
      void preferences.update("audio.custom.postProcessing.embedChapters", value);
    }}
    disabled={isBest}
  />
</div>
<div class={["flex items-center justify-between gap-4", isBest && "opacity-50"]}>
  <div class="font-medium">Embed Metadata</div>
  <Switch
    checked={postProcessing.embedMetadata}
    onCheckedChange={(value) => {
      void preferences.update("audio.custom.postProcessing.embedMetadata", value);
    }}
    disabled={isBest}
  />
</div>
