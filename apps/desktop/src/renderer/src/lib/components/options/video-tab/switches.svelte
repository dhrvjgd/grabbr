<script lang="ts">
  import { THUMB_EMBED_VIDEO_FMTS, VideoMergeOutputFormatEnum } from "@grabbr/shared/ytdlp";

  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  const videoFormat = $derived(preferences.data.video.custom.videoFormat);
  const mergeOutputFormat = $derived(videoFormat.mergeOutputFormat);
  const postProcessing = $derived(preferences.data.video.custom.postProcessing);
  const liveFromStart = $derived(
    Boolean(
      preferences.data.base.general.liveFromStart && !preferences.data.base.general.noLiveFromStart,
    ),
  );
  const audioMultistreams = $derived(
    Boolean(videoFormat.audioMultistreams && !videoFormat.noAudioMultistreams),
  );
  const videoMultistreams = $derived(
    Boolean(videoFormat.videoMultistreams && !videoFormat.noVideoMultistreams),
  );

  const isThumbnailConfigurable = $derived(THUMB_EMBED_VIDEO_FMTS.includes(mergeOutputFormat));
  const isMkv = $derived(mergeOutputFormat === VideoMergeOutputFormatEnum.MKV);
</script>

<div class={["flex items-start justify-between gap-4", !isThumbnailConfigurable && "opacity-50"]}>
  <div class="min-w-0">
    <div class="font-medium">Embed Thumbnail</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Supported containers: {THUMB_EMBED_VIDEO_FMTS.join(", ").toUpperCase()}
    </p>
  </div>
  <Switch
    aria-label="Embed Thumbnail"
    class="mt-0.5"
    checked={postProcessing.embedThumbnail}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedThumbnail", value);
    }}
    disabled={!isThumbnailConfigurable}
  />
</div>
<div class="flex items-start justify-between gap-4">
  <div class="min-w-0">
    <div class="font-medium">Embed Metadata</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Adds title, uploader, upload date, and description to the file
    </p>
  </div>
  <Switch
    aria-label="Embed Metadata"
    class="mt-0.5"
    checked={postProcessing.embedMetadata}
    onCheckedChange={(value) => {
      void preferences.update("video.custom.postProcessing.embedMetadata", value);
    }}
  />
</div>
<div class="flex items-start justify-between gap-4">
  <div class="min-w-0">
    <div class="font-medium">Keep all audio tracks</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Merges every available audio language/track into the file.{!isMkv ? " Best with MKV." : ""}
    </p>
  </div>
  <Switch
    aria-label="Keep all audio tracks"
    class="mt-0.5"
    checked={audioMultistreams}
    onCheckedChange={(value) => {
      void preferences.updateMany([
        { key: "video.custom.videoFormat.audioMultistreams", value },
        { key: "video.custom.videoFormat.noAudioMultistreams", value: !value },
      ]);
    }}
  />
</div>
<div class="flex items-start justify-between gap-4">
  <div class="min-w-0">
    <div class="font-medium">Keep all video streams</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Saves multiple video angles/streams when offered by the source.{!isMkv
        ? " Best with MKV."
        : ""}
    </p>
  </div>
  <Switch
    aria-label="Keep all video streams"
    class="mt-0.5"
    checked={videoMultistreams}
    onCheckedChange={(value) => {
      void preferences.updateMany([
        { key: "video.custom.videoFormat.videoMultistreams", value },
        { key: "video.custom.videoFormat.noVideoMultistreams", value: !value },
      ]);
    }}
  />
</div>
<div class="flex items-start justify-between gap-4">
  <div class="min-w-0">
    <div class="font-medium">Livestreams from start</div>
    <p class="text-muted-foreground text-xs leading-tight">
      Downloads live streams from the start, if the source allows rewinding.
    </p>
  </div>
  <Switch
    aria-label="Livestreams from start"
    class="mt-0.5"
    checked={liveFromStart}
    onCheckedChange={(value) => {
      void preferences.updateMany([
        { key: "base.general.liveFromStart", value },
        { key: "base.general.noLiveFromStart", value: !value },
      ]);
    }}
  />
</div>
