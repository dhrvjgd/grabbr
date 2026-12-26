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
  <title>Grabbr | {isNotFound ? "Page Not Found" : `Error ${status}`}</title>
</svelte:head>

<section class="mx-auto flex w-full max-w-7xl items-center px-5 py-20 sm:px-10 sm:py-28">
  <div class="max-w-xl">
    <p
      class="text-muted-foreground flex items-center gap-2.5 font-mono text-[11px] tracking-[0.25em] uppercase"
    >
      Error {status}
    </p>

    <p
      class="mt-5 font-mono text-[clamp(4.5rem,14vw,8.5rem)] leading-none font-bold tracking-[-0.03em]"
      aria-hidden="true"
    >
      {status}
    </p>

    <h1 class="mt-4 font-mono text-2xl font-bold tracking-tight uppercase sm:text-3xl">
      {isNotFound ? "Page not found" : "Something went wrong"}
    </h1>

    <p class="text-muted-foreground mt-4 leading-relaxed">
      {isNotFound
        ? "That link does not lead anywhere on this site."
        : (page.error?.message ?? "An unexpected error occurred.")}
    </p>

    <div class="mt-9 flex flex-wrap items-center gap-3">
      <Button href={resolve("/")} variant="brand" size="lg">
        <Icon icon={ArrowLeft01Icon} data-icon="inline-start" />
        Back home
      </Button>
      <Button href={resolve("/download")} variant="outline" size="lg">Download</Button>
    </div>
  </div>
</section>
