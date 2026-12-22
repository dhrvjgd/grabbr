<script lang="ts">
  import {
    FFmpegEncoderEnum,
    FFmpegPresetAMFEnum,
    FFmpegPresetCPUEnum,
    FFmpegPresetNVENCEnum,
    FFmpegPresetQSVEnum,
  } from "@grabbr/shared/ffmpeg";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const PRESETS = {
    [FFmpegEncoderEnum.CPU]: [
      { label: "Ultrafast", value: FFmpegPresetCPUEnum.ULTRAFAST },
      { label: "Superfast", value: FFmpegPresetCPUEnum.SUPERFAST },
      { label: "Veryfast", value: FFmpegPresetCPUEnum.VERYFAST },
      { label: "Faster", value: FFmpegPresetCPUEnum.FASTER },
      { label: "Fast", value: FFmpegPresetCPUEnum.FAST },
      { label: "Medium", value: FFmpegPresetCPUEnum.MEDIUM },
      { label: "Slow", value: FFmpegPresetCPUEnum.SLOW },
      { label: "Slower", value: FFmpegPresetCPUEnum.SLOWER },
      { label: "Veryslow", value: FFmpegPresetCPUEnum.VERYSLOW },
    ],
    [FFmpegEncoderEnum.NVIDIA]: [
      { label: "P1", value: FFmpegPresetNVENCEnum.P1 },
      { label: "P2", value: FFmpegPresetNVENCEnum.P2 },
      { label: "P3", value: FFmpegPresetNVENCEnum.P3 },
      { label: "P4", value: FFmpegPresetNVENCEnum.P4 },
      { label: "P5", value: FFmpegPresetNVENCEnum.P5 },
      { label: "P6", value: FFmpegPresetNVENCEnum.P6 },
      { label: "P7", value: FFmpegPresetNVENCEnum.P7 },
    ],
    [FFmpegEncoderEnum.AMD]: [
      { label: "Speed", value: FFmpegPresetAMFEnum.speed },
      { label: "Balanced", value: FFmpegPresetAMFEnum.balanced },
      { label: "Quality", value: FFmpegPresetAMFEnum.quality },
    ],
    [FFmpegEncoderEnum.INTEL]: [
      { label: "Veryfast", value: FFmpegPresetQSVEnum.veryfast },
      { label: "Faster", value: FFmpegPresetQSVEnum.faster },
      { label: "Fast", value: FFmpegPresetQSVEnum.fast },
      { label: "Medium", value: FFmpegPresetQSVEnum.medium },
      { label: "Slow", value: FFmpegPresetQSVEnum.slow },
    ],
  } as const;

  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(isVideoCustom && ppArgs.enabled);
  const activeEncoder = $derived(ppArgs.encoder);
  const currentPreset = $derived(ppArgs[activeEncoder].preset);
  const options = $derived(PRESETS[activeEncoder]);
</script>

<div class="space-y-1.5">
  <div class={["text-sm font-medium", !enabled && "opacity-50"]}>Preset</div>
  <ToggleGroup
    type="single"
    size="sm"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={!enabled}
    value={currentPreset}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update(
        `video.custom.postProcessing.postProcessorArgs.${activeEncoder}.preset`,
        value as never,
      );
    }}
  >
    {#each options as { label, value } (value)}
      <ToggleGroupItem {value}>{label}</ToggleGroupItem>
    {/each}
  </ToggleGroup>
</div>
