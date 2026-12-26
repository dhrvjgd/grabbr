<script lang="ts">
  import { FFmpegACodecEnum, getContainerCompatibility } from "@grabbr/shared/ffmpeg";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const AUDIO_CODECS = [
    { label: "Copy", value: FFmpegACodecEnum.COPY },
    { label: "AAC", value: FFmpegACodecEnum.AAC },
    { label: "Opus", value: FFmpegACodecEnum.LIBOPUS },
    { label: "MP3", value: FFmpegACodecEnum.LIBMP3LAME },
    { label: "FLAC", value: FFmpegACodecEnum.FLAC },
    { label: "Vorbis", value: FFmpegACodecEnum.LIBVORBIS },
  ] as const;

  const container = $derived(preferences.data.video.custom.videoFormat.mergeOutputFormat);
  const compat = $derived(getContainerCompatibility(container));
  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(ppArgs.enabled);
  const incompatible = $derived(!compat.audioCodecs.includes(ppArgs.audioCodec));
</script>

<div class="space-y-1.5">
  <div class={["text-sm font-medium", !enabled && "opacity-50"]}>Audio Codec</div>
  <ToggleGroup
    type="single"
    size="sm"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={!enabled}
    value={ppArgs.audioCodec}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update(
        "video.custom.postProcessing.postProcessorArgs.audioCodec",
        value as FFmpegACodecEnum,
      );
    }}
  >
    {#each AUDIO_CODECS as codec (codec.value)}
      {const allowed = $derived(compat.audioCodecs.includes(codec.value))}
      <ToggleGroupItem value={codec.value} disabled={!enabled || !allowed}>
        {codec.label}
      </ToggleGroupItem>
    {/each}
  </ToggleGroup>
  {#if enabled && incompatible}
    <p class="text-destructive text-xs">
      {ppArgs.audioCodec} is incompatible with {container.toUpperCase()}. Pick a supported audio
      codec or switch to MKV.
    </p>
  {/if}
</div>
