<script lang="ts">
  import { parseCustomYtDlpArgs } from "@grabbr/shared/ytdlp";

  import { preferences } from "#lib/preferences.svelte";

  import Codec from "./codec.svelte";
  import Priority from "./priority.svelte";
  import Rules from "./rules.svelte";

  const hasCustomArgs = $derived(
    parseCustomYtDlpArgs(preferences.data.base.general.customArgs).length > 0,
  );
  const isVideoCustom = $derived(preferences.data.video.preset === "custom");
</script>

<div class="space-y-3">
  {#if hasCustomArgs}
    <p class="text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs">
      Overridden by <span class="text-foreground font-medium">Custom yt-dlp Args</span> in Advanced.
    </p>
  {:else if !isVideoCustom}
    <p class="text-muted-foreground rounded-lg border border-dashed px-3 py-2 text-xs">
      Sorting applies when Video preset is set to
      <span class="text-foreground font-medium">Custom</span>.
    </p>
  {/if}
  <div class="space-y-3" class:opacity-50={hasCustomArgs} class:pointer-events-none={hasCustomArgs}>
    <p class="text-muted-foreground text-xs leading-relaxed" class:opacity-50={!isVideoCustom}>
      Rank streams by codec, dynamic range, frame rate, or size without re-encoding. Leave any
      option on Auto to use yt-dlp defaults.
    </p>
    <Codec />
    <Rules />
    <Priority />
  </div>
</div>
