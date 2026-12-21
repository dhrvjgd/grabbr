<script lang="ts">
  import { FFmpegEncoderEnum } from "@grabbr/shared/ffmpeg";

  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const QUALITY_CONFIG = {
    [FFmpegEncoderEnum.CPU]: {
      path: "video.custom.postProcessing.postProcessorArgs.cpu.crf",
      options: [
        { label: "High (18)", value: "18" },
        { label: "Balanced (23)", value: "23" },
        { label: "Compact (28)", value: "28" },
        { label: "Small (32)", value: "32" },
      ],
    },
    [FFmpegEncoderEnum.NVIDIA]: {
      path: "video.custom.postProcessing.postProcessorArgs.nvenc.cq",
      options: [
        { label: "Auto", value: "0" },
        { label: "High (19)", value: "19" },
        { label: "Balanced (24)", value: "24" },
        { label: "Compact (28)", value: "28" },
        { label: "Small (32)", value: "32" },
      ],
    },
    [FFmpegEncoderEnum.AMD]: {
      path: "video.custom.postProcessing.postProcessorArgs.amf.qp",
      options: [
        { label: "Auto", value: "-1" },
        { label: "High (19)", value: "19" },
        { label: "Balanced (24)", value: "24" },
        { label: "Compact (28)", value: "28" },
        { label: "Small (32)", value: "32" },
      ],
    },
    [FFmpegEncoderEnum.INTEL]: {
      path: "video.custom.postProcessing.postProcessorArgs.qsv.globalQuality",
      options: [
        { label: "Auto (25)", value: "25" },
        { label: "High (19)", value: "19" },
        { label: "Balanced (23)", value: "23" },
        { label: "Compact (28)", value: "28" },
        { label: "Small (32)", value: "32" },
      ],
    },
  } as const;

  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
  const ppArgs = $derived(preferences.data.video.custom.postProcessing.postProcessorArgs);
  const enabled = $derived(isVideoCustom && ppArgs.enabled);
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
