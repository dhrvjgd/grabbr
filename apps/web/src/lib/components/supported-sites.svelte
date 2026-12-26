<script lang="ts">
  import ArrowUpRight01Icon from "@hugeicons/core-free-icons/ArrowUpRight01Icon";
  import instagram from "simple-icons/icons/instagram.svg?inline";
  import soundcloud from "simple-icons/icons/soundcloud.svg?inline";
  import tiktok from "simple-icons/icons/tiktok.svg?inline";
  import vimeo from "simple-icons/icons/vimeo.svg?inline";
  import youtube from "simple-icons/icons/youtube.svg?inline";

  import Icon from "./icon.svelte";

  const sites = [
    { name: "YouTube", logo: youtube },
    { name: "Instagram", logo: instagram },
    { name: "TikTok", logo: tiktok },
    { name: "SoundCloud", logo: soundcloud },
    { name: "Vimeo", logo: vimeo },
  ];
</script>

<div class="strip">
  <h2 class="label">Works with</h2>
  <ul>
    {#each sites as site (site.name)}
      <li>
        <span style:mask-image={'url("' + site.logo + '")'} aria-hidden="true"></span>
        {site.name}
      </li>
    {/each}
  </ul>
  <a
    class="text-link"
    href="https://github.com/yt-dlp/yt-dlp/blob/master/supportedsites.md"
    target="_blank"
    rel="noopener noreferrer"
    aria-label="See more supported sites on GitHub"
  >
    &amp; more <Icon icon={ArrowUpRight01Icon} size={20} />
  </a>
</div>

<style>
  .strip,
  ul {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .strip {
    padding-block: 2.125rem;
    border-block: 1px solid var(--rule);
    gap: clamp(1rem, 4vw, 4.25rem);
  }
  .label,
  .text-link {
    color: var(--muted);
    white-space: nowrap;
  }
  .text-link {
    font-size: 0.9375rem;
  }
  ul {
    flex: 1;
  }
  li {
    display: flex;
    align-items: center;
    gap: 0.38em;
    font-size: clamp(1rem, 1.43vw, 1.3rem);
    font-weight: 690;
    letter-spacing: -0.055em;
  }
  span {
    display: block;
    width: 1.18em;
    height: 1.18em;
    mask-size: contain;
    mask-repeat: no-repeat;
    mask-position: center;
    background: currentColor;
  }
  li:first-child span,
  li:nth-child(4) span {
    width: 1.62em;
    height: 1.62em;
  }
  li:nth-child(3) {
    font-weight: 780;
  }
  li:last-child {
    font-style: italic;
    font-weight: 760;
  }
  @media (max-width: 64rem) {
    .strip {
      flex-wrap: wrap;
      justify-content: center;
      gap: 0.85rem;
      padding-block: 1.5rem;
    }
    .label,
    .text-link {
      width: 100%;
      text-align: center;
      justify-content: center;
    }
    ul {
      justify-content: center;
      gap: 1rem 2.2rem;
      flex-wrap: wrap;
    }
  }
  @media (max-width: 38rem) {
    ul {
      gap: 0.85rem 1.3rem;
    }
    li {
      font-size: 0.96rem;
    }
  }
</style>
