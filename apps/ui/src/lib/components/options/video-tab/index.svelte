<script lang="ts">
  import { parseCustomYtDlpArgs } from "@grabbr/shared/ytdlp";

  import { preferences } from "#lib/preferences.svelte";

  import Container from "./container.svelte";
  import Preset from "./preset.svelte";
  import Quality from "./quality.svelte";
  import Switches from "./switches.svelte";

  const hasCustomArgs = $derived(
    parseCustomYtDlpArgs(preferences.data.base.general.customArgs).length > 0,
  );
</script>

<div class="space-y-4">
  {#if hasCustomArgs}
    <p class="text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs">
      Overridden by <span class="text-foreground font-medium">Custom yt-dlp Args</span> in Advanced.
    </p>
  {/if}
  <div class="space-y-4" class:opacity-50={hasCustomArgs} class:pointer-events-none={hasCustomArgs}>
    <Preset />
    <Quality />
    <Container />
    <Switches />
  </div>
</div>
