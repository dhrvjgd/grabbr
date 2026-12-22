<script lang="ts">
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const preset = $derived(preferences.data.audio.preset);
</script>

<div class="space-y-1.5">
  <div class="font-medium">Preset</div>
  <ToggleGroup
    type="single"
    spacing={1}
    class="max-w-full flex-wrap"
    value={preset}
    onValueChange={(value) => {
      if (!value) return;
      void preferences.update("audio.preset", value as "best" | "custom");
    }}
  >
    <ToggleGroupItem value="best">Best</ToggleGroupItem>
    <ToggleGroupItem value="custom">Custom</ToggleGroupItem>
  </ToggleGroup>
</div>
