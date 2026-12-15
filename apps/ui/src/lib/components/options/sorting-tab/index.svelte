<script lang="ts">
  import { Switch } from "#lib/components/ui/switch";
  import { preferences } from "#lib/preferences.svelte";

  import Codec from "./codec.svelte";

  const enabled = $derived(preferences.data.video.custom.videoFormat.formatSort.enabled);
</script>

<div class="space-y-4">
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0 space-y-0.5">
      <div class="font-medium">Sorting</div>
      <p class="text-muted-foreground text-xs leading-relaxed">
        Sorting rules take priority over your selections (e.g., codec first, then resolution). You
        can use this to avoid re-encoding, but not all selected audio/video options may be
        respected.
      </p>
    </div>
    <Switch
      class="mt-0.5"
      checked={enabled}
      onCheckedChange={(value) => {
        void preferences.update("video.custom.videoFormat.formatSort.enabled", value);
      }}
    />
  </div>
  <Codec />
</div>
