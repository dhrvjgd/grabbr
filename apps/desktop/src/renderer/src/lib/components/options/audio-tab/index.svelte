<script lang="ts">
  import Chapters from "#lib/components/options/chapters.svelte";
  import SaveExtras from "#lib/components/options/save-extras.svelte";

  import Format from "./format.svelte";
  import Quality from "./quality.svelte";
  import Switches from "./switches.svelte";
</script>

<div class="space-y-4">
  <Format />
  <Quality />
  <Switches />
  <div class="border-border/70 border-t pt-3">
    <Chapters scope="audio" />
  </div>
  <div class="border-border/70 border-t pt-3">
    <SaveExtras />
  </div>
</div>
