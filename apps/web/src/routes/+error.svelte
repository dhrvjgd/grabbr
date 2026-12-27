<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import ArrowLeft02Icon from "@hugeicons/core-free-icons/ArrowLeft02Icon";

  import Icon from "#lib/components/icon.svelte";

  const title = $derived(page.status === 404 ? "Page not found" : "Something went wrong");
</script>

<svelte:head>
  <title>{title} — Grabbr</title>
</svelte:head>

<section class="wrap py-24 text-center">
  <p class="label mb-5">Error {page.status}</p>
  <h1 class="section-title">{title}<span class="text-(--accent)">.</span></h1>
  {#if page.status !== 404}
    <p class="mt-6">{page.error?.message}</p>
  {/if}
  <div class="mt-10 flex flex-wrap items-center justify-center gap-4">
    <a class="action primary" href={resolve("/")}>
      <Icon icon={ArrowLeft02Icon} size={20} />Back home
    </a>
    <a class="action outline-action" href={resolve("/download")}>Download</a>
  </div>
</section>
