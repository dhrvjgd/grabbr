<script lang="ts">
  import { resolve } from "$app/paths";
  import Add01Icon from "@hugeicons/core-free-icons/Add01Icon";
  import Download01Icon from "@hugeicons/core-free-icons/Download01Icon";
  import Film01Icon from "@hugeicons/core-free-icons/Film01Icon";
  import MusicNote02Icon from "@hugeicons/core-free-icons/MusicNote02Icon";
  import PlayListIcon from "@hugeicons/core-free-icons/PlayListIcon";

  import Icon from "#lib/components/icon.svelte";
  import OsIcon from "#lib/components/os-icon.svelte";
  import SupportedSites from "#lib/components/supported-sites.svelte";

  const features = [
    {
      icon: Film01Icon,
      title: "Video up to 8K",
      body: "Choose MP4, MKV, or WebM. Pick the video stream, audio tracks, and subtitles you want to keep.",
    },
    {
      icon: MusicNote02Icon,
      title: "Just the audio",
      body: "Save an MP3 or FLAC with cover art and track details. Split a long recording into a file for each chapter.",
    },
    {
      icon: PlayListIcon,
      title: "Whole playlists or a few favorites",
      body: "Select a few items, enter a range, or grab the whole list. Skip past downloads when you come back for new ones.",
    },
  ];

  const questions = [
    {
      question: "Is Grabbr free?",
      answer:
        "Yes. You can download and use Grabbr for free on macOS, Windows, and Linux. You don’t need a Grabbr account.",
    },
    {
      question: "How do I start a download?",
      answer:
        "Paste a link, choose Audio or Video, and click Download. For a batch, paste one link per line. Grabbr runs up to three downloads at once. You can pause and resume them from the queue.",
    },
    {
      question: "Do I need to install yt-dlp or FFmpeg?",
      answer:
        "Grabbr sets up yt-dlp, FFmpeg, and ffprobe the first time you open it. If you already have FFmpeg, you can point Grabbr to it during setup.",
    },
    {
      question: "Can I save just part of a video?",
      answer:
        "Yes. Paste a link and open Download options beside it. Enter a start and end time to save a clip. Your usual settings stay the same for the next download.",
    },
    {
      question: "How do I download only new playlist items?",
      answer:
        "In General, open Playlists and turn on Skip already downloaded. Grabbr remembers items you download from then on, even after you close the app. Resetting the archive clears that list and leaves your files alone.",
    },
    {
      question: "Can I skip sponsored segments?",
      answer:
        "Yes. Open SponsorBlock in Video settings to remove sponsored segments or mark them as chapters. All categories are off by default.",
    },
    {
      question: "Where do my files go?",
      answer:
        "In General, choose a folder or have Grabbr ask each time. Under File Naming, you can add the channel, date, or playlist number to each title. Click Show in Folder on a finished download to find the file.",
    },
  ];
</script>

<svelte:head>
  <title>Grabbr — Desktop video and audio downloader</title>
  <meta
    name="description"
    content="Download videos, audio, and playlists with Grabbr, a free desktop app for macOS, Windows, and Linux. Video up to 8K, lossless audio, and SponsorBlock."
  />
  <meta property="og:title" content="Grabbr — Desktop video and audio downloader" />
  <meta
    property="og:description"
    content="Save videos, audio, and playlists straight to your computer with yt-dlp and FFmpeg."
  />
  <meta property="og:type" content="website" />
</svelte:head>

<div class="wrap">
  <section class="hero" aria-labelledby="headline">
    <div>
      <p class="label flex items-center gap-2.5">
        <svg width="22" height="22" viewBox="0 0 22 22" fill="none" aria-hidden="true">
          <path
            stroke="var(--accent)"
            stroke-width="2.4"
            stroke-linecap="round"
            d="M2 9v4m4.5-8v12M11 2v18m4.5-13v8M20 9v4"
          />
        </svg>
        Desktop media downloader
      </p>
      <h1 class="display" id="headline">Grab it.<br />Keep it<span>.</span></h1>
      <p class="intro">
        Download videos, audio, and entire playlists from your favorite sites. Free, with no
        sign-up.
      </p>
      <div class="hero-actions">
        <a class="action primary" href={resolve("/download")}>
          <Icon icon={Download01Icon} size={22} />
          Download Grabbr
        </a>
        <div class="systems">
          <span class="sr-only">Available for macOS, Windows, and Linux</span>
          <OsIcon os="macos" size={23} />
          <OsIcon os="windows" size={20} />
          <OsIcon os="linux" size={24} />
        </div>
      </div>
    </div>
    <div class="art">
      <enhanced:img
        src="#lib/assets/grab.png?w=480;720;1080;1402&format=avif;webp"
        sizes="(max-width: 768px) min(88vw, 448px), (max-width: 1390px) 47vw, 657px"
        alt=""
        fetchpriority="high"
      />
    </div>
  </section>

  <SupportedSites />

  <section class="features" id="features" aria-labelledby="inside">
    <div>
      <h2 class="section-title" id="inside">Inside Grabbr<span>.</span></h2>
      <ul>
        {#each features as feature (feature.title)}
          <li>
            <Icon icon={feature.icon} size={28} />
            <div>
              <h3>{feature.title}</h3>
              <p>{feature.body}</p>
            </div>
          </li>
        {/each}
      </ul>
    </div>
    <div class="preview">
      <div class="window">
        <div class="bar" aria-hidden="true"><i></i><i></i><i></i></div>
        <enhanced:img
          src="#lib/assets/screenshots/queue.png?w=560;960;1520"
          loading="lazy"
          sizes="(max-width: 840px) 83vw, 540px"
          alt="Grabbr’s desktop queue showing a completed audio download, a video downloading, and a paused download."
        />
      </div>
    </div>
  </section>

  <section class="faq" id="faq" aria-labelledby="questions">
    <div>
      <h2 class="section-title" id="questions">FAQ<span>.</span></h2>
      <a class="action" href={resolve("/download")}>
        <Icon icon={Download01Icon} size={21} />
        Download Grabbr
      </a>
    </div>
    <div>
      {#each questions as item (item.question)}
        <details>
          <summary>
            {item.question}
            <Icon icon={Add01Icon} size={25} />
          </summary>
          <p>{item.answer}</p>
        </details>
      {/each}
    </div>
  </section>
</div>

<style>
  h1 span,
  h2 span {
    color: var(--accent);
  }
  .hero {
    display: grid;
    grid-template-columns: 46% 54%;
    align-items: center;
    padding-block: clamp(3.75rem, 5.4vw, 5rem) clamp(4rem, 6vw, 5.75rem);
  }

  h1 {
    font-size: clamp(5rem, 10vw, 9.125rem);
    margin-block: 0.19em 0.2em;
    line-height: 0.92;
  }

  .intro {
    font-weight: 450;
    color: var(--muted);
    font-size: clamp(1.05rem, 1.47vw, 1.3rem);
    letter-spacing: -0.025em;
    line-height: 1.48;
    max-width: min(23em, 94%);
    text-wrap: balance;
  }

  .hero-actions,
  .systems {
    display: flex;
    align-items: center;
  }
  .hero-actions {
    gap: 1.7rem;
    margin-top: 2rem;
  }
  .systems {
    gap: 0.95rem;
    color: var(--muted);
  }
  .hero .action {
    min-height: 3.875rem;
    padding-inline: 1.85rem;
    font-size: 1.125rem;
  }
  .art {
    width: 100%;
  }
  :global(.dark) .art {
    filter: drop-shadow(0 0 1.5px #faf7ef);
  }

  .features,
  .faq {
    display: grid;
    grid-template-columns: 0.9fr 1.1fr;
    gap: clamp(3.5rem, 7vw, 7.5rem);
    padding-block: clamp(5rem, 8vw, 8rem);
    align-items: center;
  }
  .features ul {
    display: grid;
    margin-top: 2.75rem;
    gap: 1.8rem;
  }
  .features li {
    display: flex;
    gap: 1.2rem;
  }
  .features li :global(svg) {
    flex-shrink: 0;
    color: var(--accent);
  }
  h3,
  summary {
    font-size: clamp(1.15rem, 1.55vw, 1.35rem);
    font-weight: 670;
    letter-spacing: -0.035em;
    line-height: 1.35;
  }

  .features p,
  .faq p {
    color: var(--muted);
    font-size: 1.05rem;
    letter-spacing: -0.015em;
    line-height: 1.55;
  }
  .features p {
    margin-top: 0.4rem;
  }

  .preview {
    padding: 9% 8%;
    border-radius: 1.4rem;
    background-color: var(--orange);
    background-image: radial-gradient(#36120946 0.85px, transparent 1px);
    background-size: 4px 4px;
  }

  .window {
    border-radius: 0.9rem;
    border: 2px solid #161412;
    overflow: hidden;
    box-shadow: 5px 6px 0 #161412;
    background: #161412;
  }
  .bar {
    display: flex;
    gap: 5px;
    align-items: center;
    padding: 1.7% 2.6%;
  }
  .bar i {
    width: 1.65%;
    aspect-ratio: 1;
    border-radius: 50%;
    background: #eee9e1;
  }

  .faq {
    align-items: start;
    grid-template-columns: 0.65fr 1.35fr;
    border-top: 1px solid var(--rule);
  }
  .faq .action {
    margin-top: 2rem;
  }
  details {
    border-bottom: 1px solid var(--rule);
  }
  details:first-child {
    border-top: 1px solid var(--rule);
  }
  details p {
    padding: 0 2.5rem 1.5rem 0;
  }
  summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    list-style: none;
    padding-block: 1.45rem;
  }
  summary::-webkit-details-marker {
    display: none;
  }
  summary :global(svg) {
    flex-shrink: 0;
  }
  details[open] summary :global(svg) {
    transform: rotate(45deg);
    color: var(--accent);
  }
  @media (prefers-reduced-motion: no-preference) {
    summary :global(svg) {
      transition: transform 180ms var(--ease);
    }
  }
  @media (hover: hover) and (pointer: fine) {
    summary:hover {
      color: var(--focus);
    }
  }
  @media (max-width: 59rem) {
    .hero-actions {
      gap: 1.1rem;
    }
    .hero .action {
      min-height: 3.45rem;
      padding-inline: 1.2rem;
      font-size: 1rem;
    }
    .systems {
      gap: 0.6rem;
    }
    .features,
    .faq {
      grid-template-columns: 1fr;
      gap: 2.5rem;
    }
    .features ul {
      margin-top: 2rem;
    }
    .faq > div:first-child {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      align-items: center;
      justify-content: space-between;
    }
    .faq .action {
      margin-top: 0;
      font-size: 0.925rem;
      padding-inline: 1.1rem;
      min-height: 3rem;
    }
  }
  @media (max-width: 48rem) {
    .hero {
      grid-template-columns: 1fr;
      justify-items: center;
      text-align: center;
      padding-block: 3rem;
      gap: 2.5rem;
    }
    h1 {
      font-size: clamp(4.75rem, 19.5vw, 7rem);
      margin-block: 0.26em;
    }
    .label {
      font-size: 0.69rem;
      justify-content: center;
    }
    .intro {
      margin-inline: auto;
      max-width: 22em;
    }
    .hero-actions {
      margin-top: 1.5rem;
      justify-content: center;
    }
    .art {
      width: min(96%, 28rem);
    }
    .features,
    .faq {
      padding-block: 3.75rem;
    }
  }
  @media (max-width: 22rem) {
    .hero-actions {
      flex-direction: column;
    }
    h1 {
      font-size: 20vw;
    }
  }
</style>
