<script lang="ts">
  import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
  import { HugeiconsIcon } from "@hugeicons/svelte";

  import { Switch } from "#lib/components/ui/switch";
  import { ToggleGroup, ToggleGroupItem } from "#lib/components/ui/toggle-group";
  import { preferences } from "#lib/preferences.svelte";

  const panelId = $props.id();
  let open = $state(false);

  const fs = $derived(preferences.data.base.filesystem);
  const thumb = $derived(preferences.data.base.thumbnail);
  const convertThumb = $derived(
    preferences.data.video.custom.postProcessing.convertThumbnails ?? "none",
  );

  const writeThumbnail = $derived(Boolean(thumb?.writeThumbnail && !thumb.noWriteThumbnail));
  const writeDescription = $derived(Boolean(fs.writeDescription && !fs.noWriteDescription));
  const cleanInfoJson = $derived(fs.cleanInfoJson !== false && !fs.noCleanInfoJson);
  const writeComments = $derived(Boolean(fs.writeComments && !fs.noWriteComments));
  const writeInfoJson = $derived(writeComments || Boolean(fs.writeInfoJson && !fs.noWriteInfoJson));

  const activeCount = $derived(
    [writeThumbnail, writeDescription, writeInfoJson, writeComments].filter(Boolean).length,
  );
</script>

<div>
  <button
    type="button"
    class="flex w-full cursor-pointer items-center justify-between gap-2 text-left"
    aria-expanded={open}
    aria-controls={panelId}
    onclick={() => {
      open = !open;
    }}
  >
    <div class="min-w-0">
      <div class="flex items-center gap-1.5">
        <span class="font-medium">Save Extras</span>
        {#if activeCount > 0}
          <span
            class="border-border text-muted-foreground rounded border px-1.5 py-0.5 text-[10px] leading-none"
          >
            {activeCount} on
          </span>
        {/if}
      </div>
      <p class="text-muted-foreground text-xs leading-tight">
        Save extra files next to downloads (thumbnail, description, info, comments).
      </p>
    </div>
    <HugeiconsIcon
      icon={ArrowDown01Icon}
      size={15}
      class="text-muted-foreground shrink-0 transition-transform duration-150 {open
        ? 'rotate-180'
        : ''}"
    />
  </button>

  {#if open}
    <div id={panelId} class="space-y-3 pt-3">
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-4">
          <div class="text-sm font-medium">Thumbnail image</div>
          <Switch
            aria-label="Save thumbnail image"
            checked={writeThumbnail}
            onCheckedChange={(value) => {
              void preferences.update("base.thumbnail", {
                ...thumb,
                writeThumbnail: value,
                noWriteThumbnail: !value,
              });
            }}
          />
        </div>
        {#if writeThumbnail}
          <div class="flex items-center justify-between gap-2 pl-2">
            <span class="text-muted-foreground text-xs">Convert format</span>
            <ToggleGroup
              type="single"
              size="sm"
              spacing={1}
              value={convertThumb}
              onValueChange={(value) => {
                if (!value) return;
                void preferences.update(
                  "video.custom.postProcessing.convertThumbnails",
                  value === "none" ? undefined : (value as "jpg" | "png" | "webp"),
                );
              }}
            >
              <ToggleGroupItem value="none">Original</ToggleGroupItem>
              <ToggleGroupItem value="jpg">JPG</ToggleGroupItem>
              <ToggleGroupItem value="png">PNG</ToggleGroupItem>
              <ToggleGroupItem value="webp">WebP</ToggleGroupItem>
            </ToggleGroup>
          </div>
        {/if}
      </div>

      <div class="flex items-center justify-between gap-4">
        <div class="text-sm font-medium">Description (.description)</div>
        <Switch
          aria-label="Save description"
          checked={writeDescription}
          onCheckedChange={(value) => {
            void preferences.updateMany([
              { key: "base.filesystem.writeDescription", value },
              { key: "base.filesystem.noWriteDescription", value: !value },
            ]);
          }}
        />
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between gap-4">
          <div class="text-sm font-medium">Metadata JSON (.info.json)</div>
          <Switch
            aria-label="Save metadata JSON"
            checked={writeInfoJson}
            disabled={writeComments}
            onCheckedChange={(value) => {
              void preferences.updateMany([
                { key: "base.filesystem.writeInfoJson", value },
                { key: "base.filesystem.noWriteInfoJson", value: !value },
              ]);
            }}
          />
        </div>
        {#if writeInfoJson}
          <div class="flex items-center justify-between gap-4 pl-2">
            <span class="text-muted-foreground text-xs">Strip bulky internal fields</span>
            <Switch
              aria-label="Clean metadata JSON"
              checked={cleanInfoJson}
              onCheckedChange={(value) => {
                void preferences.updateMany([
                  { key: "base.filesystem.cleanInfoJson", value },
                  { key: "base.filesystem.noCleanInfoJson", value: !value },
                ]);
              }}
            />
          </div>
        {/if}
      </div>

      <div class="flex items-center justify-between gap-4">
        <div class="min-w-0">
          <div class="text-sm font-medium">Comments</div>
          <p class="text-muted-foreground text-[11px] leading-tight">
            Also saves metadata JSON. Fetching comments takes longer.
          </p>
        </div>
        <Switch
          aria-label="Save comments"
          checked={writeComments}
          onCheckedChange={(value) => {
            void preferences.updateMany([
              { key: "base.filesystem.writeComments", value },
              { key: "base.filesystem.noWriteComments", value: !value },
            ]);
          }}
        />
      </div>
    </div>
  {/if}
</div>
