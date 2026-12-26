<script lang="ts">
  import { resolve } from "$app/paths";
  import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";

  import { RELEASES_URL, REPO_URL } from "#lib/releases.js";

  import Icon from "./icon.svelte";
</script>

<footer class="wrap">
  <div class="flex flex-wrap items-center justify-between gap-x-10 gap-y-5">
    <span
      >Made by <a
        class="text-link"
        href="https://dhrvjgd.tech"
        target="_blank"
        rel="noopener noreferrer">Dhruv Jangid<Icon icon={ArrowUpRight01Icon} size={18} /></a
      ></span
    >
    <nav class="flex flex-wrap gap-x-6 gap-y-3" aria-label="Footer">
      <a class="text-link" href="{resolve('/')}#features">Features</a>
      <a class="text-link" href="{resolve('/')}#faq">FAQ</a>
      <a class="text-link" href={RELEASES_URL} target="_blank" rel="noopener noreferrer"
        >Releases<Icon icon={ArrowUpRight01Icon} size={18} /></a
      >
      <a class="text-link" href={REPO_URL} target="_blank" rel="noopener noreferrer"
        >GitHub<Icon icon={ArrowUpRight01Icon} size={18} /></a
      >
    </nav>
  </div>
  <p>
    Grabbr is independent and has no affiliation with the sites it supports. All trademarks belong
    to their respective owners. Only download media you have permission to save and follow each
    site's terms and applicable laws.
  </p>
</footer>

<style>
  footer {
    border-top: 1px solid var(--rule);
    padding-block: 2.25rem;
    font-size: 0.925rem;
    letter-spacing: -0.02em;
  }

  p {
    color: var(--muted);
    font-size: 0.8rem;
    line-height: 1.55;
    margin-top: 1.35rem;
    max-width: 55rem;
    letter-spacing: 0;
  }

  span .text-link {
    vertical-align: bottom;
  }
</style>
