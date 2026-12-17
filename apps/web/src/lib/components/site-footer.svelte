<script lang="ts">
  import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";

  import Icon from "#lib/components/icon.svelte";
  import { RELEASES_URL, REPO_URL } from "#lib/releases.js";
</script>

<footer class="border-border/50 border-t">
  <div
    class="text-muted-foreground mx-auto flex max-w-6xl flex-col gap-3 px-6 py-6 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-10"
  >
    <p>Grabbr — Free for Mac, Windows & Linux</p>

    <div class="flex flex-wrap items-center gap-x-5 gap-y-2">
      <a
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="hover:text-foreground inline-flex items-center gap-1 transition-colors"
      >
        GitHub
        <Icon icon={ArrowUpRight01Icon} class="size-3 opacity-60" />
      </a>
      <a
        href={RELEASES_URL}
        target="_blank"
        rel="noopener noreferrer"
        class="hover:text-foreground inline-flex items-center gap-1 transition-colors"
      >
        Releases
        <Icon icon={ArrowUpRight01Icon} class="size-3 opacity-60" />
      </a>
      <a
        href="https://dhrvjgd.tech"
        target="_blank"
        rel="noopener noreferrer"
        class="hover:text-foreground inline-flex items-center gap-1 transition-colors"
      >
        dhrvjgd.tech
        <Icon icon={ArrowUpRight01Icon} class="size-3 opacity-60" />
      </a>
    </div>
  </div>
</footer>
