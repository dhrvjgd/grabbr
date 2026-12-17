<script lang="ts">
  import "../app.css";

  import { ModeWatcher } from "mode-watcher";

  import grabbrIcon from "#lib/assets/grabbr-icon.png";
  import SiteFooter from "#lib/components/site-footer.svelte";
  import SiteHeader from "#lib/components/site-header.svelte";

  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <link rel="icon" type="image/png" href={grabbrIcon} />
</svelte:head>

<ModeWatcher defaultMode="dark" />

<div class="flex min-h-dvh flex-col">
  <SiteHeader />
  <main class="flex-1">
    {@render children()}
  </main>
  <SiteFooter />
</div>
