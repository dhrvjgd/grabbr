<script lang="ts">
  import "../app.css";
  import font from "@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url";

  import appIcon from "#lib/assets/grabbr-icon.png";
  import SiteFooter from "#lib/components/site-footer.svelte";
  import SiteHeader from "#lib/components/site-header.svelte";

  import type { LayoutProps } from "./$types";

  let { children }: LayoutProps = $props();
</script>

<svelte:head>
  <link rel="preload" href={font} as="font" type="font/woff2" crossorigin="anonymous" />
  <link rel="icon" type="image/png" href={appIcon} />
</svelte:head>

<div class="flex min-h-dvh flex-col">
  <a class="skip" href="#content">Skip to content</a>
  <SiteHeader />
  <main id="content" class="flex-1">
    {@render children()}
  </main>
  <SiteFooter />
</div>

<style>
  .skip {
    position: absolute;
    left: 1rem;
    top: 1rem;
    z-index: 5;
    padding: 0.75rem;
    background: var(--paper);
  }

  .skip:not(:focus) {
    clip-path: inset(50%);
    pointer-events: none;
  }
</style>
