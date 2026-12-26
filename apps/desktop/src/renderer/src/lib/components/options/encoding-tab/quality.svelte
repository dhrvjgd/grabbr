<script lang="ts">
  import {
    DEFAULT_VAAPI_CONFIG,
    DEFAULT_VIDEOTOOLBOX_CONFIG,
    FFmpegEncoderEnum,
  } from "@grabbr/shared/ffmpeg";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const QUALITY_CONFIG = {
    [FFmpegEncoderEnum.CPU]: {
      path: "video.custom.postProcessing.postProcessorArgs.cpu.crf",
      options: [
        { label: "Lossless", value: "0" },
        { label: "High", value: "16" },
        { label: "Balanced", value: "20" },
        { label: "Small", value: "28" },
      ],
    },
    [FFmpegEncoderEnum.NVIDIA]: {
      path: "video.custom.postProcessing.postProcessorArgs.nvenc.cq",
      options: [
        { label: "Lossless", value: "0" },
        { label: "High", value: "16" },
        { label: "Balanced", value: "20" },
        { label: "Small", value: "28" },
      ],
    },
    [FFmpegEncoderEnum.AMD]: {
      path: "video.custom.postProcessing.postProcessorArgs.amf.qp",
      options: [
        { label: "Near-lossless", value: "0" },
        { label: "High", value: "16" },
        { label: "Balanced", value: "20" },
        { label: "Small", value: "28" },
      ],
    },
    [FFmpegEncoderEnum.INTEL]: {
      path: "video.custom.postProcessing.postProcessorArgs.qsv.globalQuality",
      options: [
        { label: "Near-lossless", value: "1" },
        { label: "High", value: "16" },
        { label: "Balanced", value: "20" },
        { label: "Small", value: "28" },
      ],
    },
    [FFmpegEncoderEnum.VIDEOTOOLBOX]: {
      path: "video.custom.postProcessing.postProcessorArgs.videotoolbox.quality",
      options: [
        { label: "High", value: "80" },
        { label: "Balanced", value: "65" },
        { label: "Small", value: "35" },
      ],
    },
    [FFmpegEncoderEnum.VAAPI]: {
      path: "video.custom.postProcessing.postProcessorArgs.vaapi.qp",
      options: [
        { label: "High", value: "16" },
        { label: "Balanced", value: "20" },
        { label: "Small", value: "28" },
      ],
    },
  } as const;

  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(ppArgs.enabled);
  const activeEncoder = $derived(ppArgs.encoder);

  const currentValue = $derived.by(() => {
    switch (activeEncoder) {
      case FFmpegEncoderEnum.CPU:
        return String(ppArgs[FFmpegEncoderEnum.CPU].crf);
      case FFmpegEncoderEnum.NVIDIA:
        return String(ppArgs[FFmpegEncoderEnum.NVIDIA].cq);
      case FFmpegEncoderEnum.AMD:
        return String(ppArgs[FFmpegEncoderEnum.AMD].qp);
      case FFmpegEncoderEnum.INTEL:
        return String(ppArgs[FFmpegEncoderEnum.INTEL].globalQuality);
      case FFmpegEncoderEnum.VIDEOTOOLBOX:
        return String(
          (ppArgs[FFmpegEncoderEnum.VIDEOTOOLBOX] ?? DEFAULT_VIDEOTOOLBOX_CONFIG).quality,
        );
      case FFmpegEncoderEnum.VAAPI:
        return String((ppArgs[FFmpegEncoderEnum.VAAPI] ?? DEFAULT_VAAPI_CONFIG).qp);
    }
  });

  const config = $derived(QUALITY_CONFIG[activeEncoder]);
</script>

<div class="space-y-1.5">
  <div class={["text-sm font-medium", !enabled && "opacity-50"]}>Quality</div>
  <ToggleGroup
    type="single"
    size="sm"
    spacing={1}
    class="max-w-full flex-wrap"
    disabled={!enabled}
    value={currentValue}
    onValueChange={(value) => {
      if (!value) return;
      const numeric = Number(value);
      if (Number.isNaN(numeric)) return;
      void preferences.update(config.path, numeric);
    }}
  >
    {#each config.options as { label, value } (value)}
      <ToggleGroupItem {value}>{label}</ToggleGroupItem>
    {/each}
  </ToggleGroup>
</div>
