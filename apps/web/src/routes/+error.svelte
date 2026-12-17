<script lang="ts">
  import { resolve } from "$app/paths";
  import { page } from "$app/state";
  import ArrowLeft01Icon from "@hugeicons/core-free-icons/ArrowLeft01Icon";

  import Icon from "#lib/components/icon.svelte";
  import { Button } from "#lib/components/ui/button/index.js";

  const status = $derived(page.status);
  const isNotFound = $derived(status === 404);
</script>

<svelte:head>
  <title>{status} — Grabbr</title>
</svelte:head>

<section
  class="mx-auto flex min-h-[calc(100dvh-10rem)] w-full max-w-6xl items-center px-6 py-12 sm:px-10"
>
  <div class="max-w-md">
    <p class="text-muted-foreground inline-flex items-center gap-2 font-mono text-xs">
      <span class="bg-brand size-1.5 rounded-full"></span>
      {status}
    </p>

    <h1 class="mt-4 text-[clamp(2.2rem,5vw,3.5rem)] leading-[1.0] font-medium tracking-[-0.04em]">
      {isNotFound ? "Page not found." : "Something went wrong."}
    </h1>

    <p class="text-muted-foreground mt-4 text-sm leading-relaxed">
      {isNotFound
        ? "That link doesn't lead anywhere on this site."
        : (page.error?.message ?? "An unexpected error occurred.")}
    </p>

    <div class="mt-8 flex items-center gap-3">
      <Button href={resolve("/")} variant="brand" size="lg">
        <Icon icon={ArrowLeft01Icon} data-icon="inline-start" />
        Back home
      </Button>
      <Button href={resolve("/download")} variant="outline" size="lg">
        Download
      </Button>
    </div>
  </div>
</section>
