<script lang="ts">
  import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";

  import Icon from "#lib/components/icon.svelte";
  import { REPO_URL } from "#lib/releases.js";
</script>

<footer class="overflow-hidden">
  <div class="mx-auto w-full max-w-7xl px-5 pt-10 sm:px-10">
    <div class="flex flex-col items-center gap-4 pb-10">
      <nav aria-label="Footer" class="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
        <a
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 font-mono text-[11px] tracking-[0.12em] uppercase transition-colors"
        >
          GitHub
          <Icon icon={ArrowUpRight01Icon} class="size-3 opacity-60" />
        </a>
        <a
          href="https://dhrvjgd.tech"
          target="_blank"
          rel="noopener noreferrer"
          class="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 font-mono text-[11px] tracking-[0.12em] uppercase transition-colors"
        >
          dhrvjgd.tech
          <Icon icon={ArrowUpRight01Icon} class="size-3 opacity-60" />
        </a>
      </nav>
      <p class="text-muted-foreground/75 max-w-xl text-center text-[11px] leading-relaxed">
        Grabbr is not affiliated with, endorsed by, or sponsored by YouTube, Google LLC, Instagram,
        or Meta Platforms, Inc. All product names and trademarks belong to their respective owners.
        Users are responsible for complying with applicable laws and the terms of service of the
        sites they access.
      </p>
    </div>
  </div>

  <p
    aria-hidden="true"
    class="text-foreground/10 pointer-events-none -mb-[0.23em] text-center font-mono text-[19vw] leading-none font-bold tracking-[-0.04em] uppercase select-none"
  >
    Grabbr
  </p>
</footer>
