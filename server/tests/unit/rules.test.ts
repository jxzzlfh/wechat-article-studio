import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  coverPresets,
  fontRenderingCompatibility,
  illustrationPresets
} from "../../src/services/image-presets.js";
import { excludedGalleryThemes, m1Themes } from "../../src/services/themes.js";

const vendorThemes = path.resolve(process.cwd(), "vendor/xiaohu-wechat-format/themes");

describe("M1 versioned rules", () => {
  it("keeps exactly 25 cover and 20 illustration presets", () => {
    expect(coverPresets).toHaveLength(25);
    expect(illustrationPresets).toHaveLength(20);
    expect(new Set(coverPresets.map((item) => item.id)).size).toBe(25);
    expect(new Set(illustrationPresets.map((item) => item.id)).size).toBe(20);
  });

  it("has a valid font/rendering compatibility fallback", () => {
    expect(fontRenderingCompatibility.clean).toContain("digital");
    expect(fontRenderingCompatibility.handwritten).not.toContain("pixel");
    expect(Object.values(fontRenderingCompatibility).every((values) => values.length > 0)).toBe(
      true
    );
  });

  it("vendors 85 parseable themes and exposes exactly 34 unique M1 themes", () => {
    const files = readdirSync(vendorThemes).filter((file) => file.endsWith(".json"));
    expect(files).toHaveLength(85);
    files.forEach((file) =>
      expect(() => JSON.parse(readFileSync(path.join(vendorThemes, file), "utf8"))).not.toThrow()
    );
    expect(m1Themes).toHaveLength(34);
    expect(new Set(m1Themes).size).toBe(34);
    expect(m1Themes.every((theme) => files.includes(`${theme}.json`))).toBe(true);
    expect(
      excludedGalleryThemes.some((theme) => (m1Themes as readonly string[]).includes(theme))
    ).toBe(false);
  });
});
