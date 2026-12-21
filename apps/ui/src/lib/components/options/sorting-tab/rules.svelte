<script lang="ts">
  import { FormatSortHdrEnum } from "@grabbr/shared/ytdlp";

  import { Switch } from "#lib/components/ui/switch";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const AUTO = "auto";

  const HDR_MODES = [
    { value: AUTO, name: "Auto" },
    { value: FormatSortHdrEnum.SDR, name: "SDR" },
    { value: FormatSortHdrEnum.HDR10, name: "HDR10" },
    { value: FormatSortHdrEnum.HDR10_PLUS, name: "HDR10+" },
    { value: FormatSortHdrEnum.DV, name: "Dolby Vision" },
  ] as const;

  const FPS_OPTIONS = [
    { value: AUTO, name: "Auto" },
    { value: "60", name: "60" },
    { value: "30", name: "30" },
    { value: "24", name: "24" },
  ] as const;

  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
  const formatSort = $derived(preferences.data.video.custom.videoFormat.formatSort);
  const active = $derived(isVideoCustom);

  const hdrValue = $derived(formatSort.hdr ?? AUTO);
  const fpsValue = $derived(formatSort.fps != null ? String(formatSort.fps) : AUTO);
</script>

<div class="space-y-3">
  <div class="space-y-1.5">
    <div class={["text-sm font-medium", !active && "opacity-50"]}>Dynamic Range</div>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      class="max-w-full flex-wrap"
      disabled={!active}
      value={hdrValue}
      onValueChange={(value) => {
        if (!value) return;
        void preferences.update(
          "video.custom.videoFormat.formatSort.hdr",
          value === AUTO ? null : (value as FormatSortHdrEnum),
        );
      }}
    >
      {#each HDR_MODES as mode (mode.value)}
        <ToggleGroupItem value={mode.value}>
          {mode.name}
        </ToggleGroupItem>
      {/each}
    </ToggleGroup>
  </div>

  <div class="space-y-1.5">
    <div class={["text-sm font-medium", !active && "opacity-50"]}>Max FPS</div>
    <ToggleGroup
      type="single"
      size="sm"
      spacing={1}
      class="max-w-full flex-wrap"
      disabled={!active}
      value={fpsValue}
      onValueChange={(value) => {
        if (!value) return;
        void preferences.update(
          "video.custom.videoFormat.formatSort.fps",
          value === AUTO ? null : Number(value),
        );
      }}
    >
      {#each FPS_OPTIONS as fps (fps.value)}
        <ToggleGroupItem value={fps.value}>
          {fps.name}
        </ToggleGroupItem>
      {/each}
    </ToggleGroup>
  </div>

  <div class="flex items-center justify-between gap-4">
    <div class={["min-w-0 space-y-0.5", !active && "opacity-50"]}>
      <div class="text-sm font-medium">Prefer Smaller Files</div>
      <p class="text-muted-foreground text-xs">Favors smallest file size and bitrate</p>
    </div>
    <Switch
      disabled={!active}
      checked={formatSort.preferSmallest ?? false}
      onCheckedChange={(value) => {
        void preferences.update("video.custom.videoFormat.formatSort.preferSmallest", value);
      }}
    />
  </div>
</div>
