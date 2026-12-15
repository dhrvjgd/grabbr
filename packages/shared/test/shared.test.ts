import { describe, expect, test } from "bun:test";

import { Effect, Schema } from "effect";

import { FFmpegEncoderEnum } from "../src/ffmpeg";
import {
  DefaultPreferences,
  getByPath,
  isPreferencePath,
  PreferencesSchema,
  withByPath,
} from "../src/preferences";
import { decodeMediaUrl, isValidUrl } from "../src/url";

describe("Media URL validation", () => {
  test("accepts valid YouTube and Instagram URLs", async () => {
    const validUrls = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ",
      "https://www.youtube.com/shorts/abc123",
      "https://www.youtube.com/live/live123",
      "https://www.youtube.com/embed/embed123",
      "  https://www.instagram.com/reel/C12345/  ",
      "https://instagram.com/p/C12345",
      "https://m.instagram.com/tv/C12345",
    ];

    for (const url of validUrls) {
      expect(isValidUrl(url)).toBe(true);
      const parsed = await Effect.runPromise(decodeMediaUrl(url));
      expect(parsed).toBe(url.trim());
    }
  });

  test("rejects unsupported hosts, missing video ids, and non-http protocols", () => {
    const invalidUrls = [
      "",
      "   ",
      "not-a-url",
      "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch",
      "https://www.youtube.com/watch?v=",
      "https://youtu.be/",
      "https://www.youtube.com/shorts/",
      "https://www.youtube.com/channel/UC123",
      "https://www.instagram.com/username/",
      "https://www.instagram.com/reel/",
      "https://vimeo.com/123456",
    ];

    for (const url of invalidUrls) {
      expect(isValidUrl(url)).toBe(false);
    }
  });
});

describe("Preferences schema and immutable path helpers", () => {
  test("validates DefaultPreferences and rejects out-of-range fields", () => {
    const decode = Schema.decodeUnknownSync(PreferencesSchema);
    expect(() => decode(DefaultPreferences)).not.toThrow();

    const invalidType = { ...DefaultPreferences, type: "podcast" };
    expect(() => decode(invalidType)).toThrow();

    const invalidCrf = withByPath(
      DefaultPreferences,
      "video.custom.postProcessing.postProcessorArgs.cpu.crf",
      99,
    );
    expect(() => decode(invalidCrf)).toThrow();
  });

  test("validates youtube playerClient preference paths and values", () => {
    expect(isPreferencePath("base.extractor.playerClient")).toBe(true);

    const decode = Schema.decodeUnknownSync(PreferencesSchema);
    const spoofed = withByPath(DefaultPreferences, "base.extractor.playerClient", "tv_simply");
    expect(() => decode(spoofed)).not.toThrow();
    expect(getByPath(spoofed, "base.extractor.playerClient")).toBe("tv_simply");

    const visionos = withByPath(DefaultPreferences, "base.extractor.playerClient", "visionos");
    expect(() => decode(visionos)).not.toThrow();

    const bogus = withByPath(DefaultPreferences, "base.extractor.playerClient", "smarttv");
    expect(() => decode(bogus)).toThrow();
  });

  test("withByPath works on proxied state (Svelte $state) instead of throwing", () => {
    // Svelte $state proxies cannot be passed to structuredClone.
    const proxied = new Proxy(structuredClone(DefaultPreferences), {});

    const updated = withByPath(proxied, "audio.preset", "custom");

    expect(getByPath(updated, "audio.preset")).toBe("custom");
    expect(getByPath(proxied, "audio.preset")).toBe("best");
    // Result must be plain data, not another proxy wrapping the source.
    expect(Reflect.getPrototypeOf(updated)).toBe(Object.prototype);
    expect(getByPath(updated, "supportedEncoders")).toEqual(["cpu"]);
  });

  test("withByPath returns updated clone without mutating original", () => {
    const updated = withByPath(DefaultPreferences, "supportedEncoders", [
      FFmpegEncoderEnum.CPU,
      FFmpegEncoderEnum.NVIDIA,
    ]);

    expect(getByPath(updated, "supportedEncoders")).toEqual([
      FFmpegEncoderEnum.CPU,
      FFmpegEncoderEnum.NVIDIA,
    ]);
    expect(DefaultPreferences.supportedEncoders).toEqual([FFmpegEncoderEnum.CPU]);
  });
});
