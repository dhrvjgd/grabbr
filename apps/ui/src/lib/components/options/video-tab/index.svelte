<script lang="ts">
  import Container from "./container.svelte";
  import Preset from "./preset.svelte";
  import Quality from "./quality.svelte";
  import Switches from "./switches.svelte";
</script>

<div class="space-y-4">
  <Preset />
  <Quality />
  <Container />
  <Switches />
</div>
