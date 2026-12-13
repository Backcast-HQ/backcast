import { readFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { changedFiles, changedShare, TOLERANCE } from "../e2e/docs-shots-diff.ts";
import { DOCS_SHOT_DIR } from "../e2e/docs-shots.ts";

// The refresh workflow keeps a re-taken docs screenshot only when it changed beyond the tolerance.
const W = 200;
const H = 100;

/** A flat picture, with its first `n` pixels in another color. */
function picture(n: number, { width = W, background = 0xf4 } = {}): Promise<Buffer> {
  const raw = Buffer.alloc(width * H * 3, background);
  raw.fill(0x10, 0, n * 3);
  return sharp(raw, { raw: { width, height: H, channels: 3 } })
    .png()
    .toBuffer();
}

describe("docs screenshot diff", () => {
  it("finds nothing changed in the same picture, or in one a shade off everywhere (anti-aliasing, a re-quantized palette)", async () => {
    expect(await changedShare(await picture(10), await picture(10))).toBe(0);
    expect(await changedShare(await picture(0), await picture(0, { background: 0xf0 }))).toBe(0);
  });

  it("counts the share of pixels that changed, and a new size as all of them", async () => {
    expect(await changedShare(await picture(0), await picture(100))).toBe(100 / (W * H));
    expect(await changedShare(await picture(0), await picture(0, { width: W + 1 }))).toBe(1);
  });

  it("keeps a file only when it changed beyond the tolerance, or is new", async () => {
    const within = Math.floor(TOLERANCE * W * H);
    const now: Record<string, Buffer> = {
      "same.png": await picture(5),
      "nudged.png": await picture(within),
      "moved.png": await picture(within + 1),
      "new.png": await picture(5),
    };
    const before: Record<string, Buffer | null> = {
      "same.png": await picture(5),
      "nudged.png": await picture(0),
      "moved.png": await picture(0),
      "new.png": null,
    };
    const files = Object.keys(now);
    expect(
      await changedFiles(
        files,
        (f) => now[f] as Buffer,
        (f) => before[f] ?? null,
      ),
    ).toEqual(["moved.png", "new.png"]);
  });

  it("sees the committed screenshots as unchanged against themselves", async () => {
    const file = join(DOCS_SHOT_DIR, "overview-desktop-light.png");
    const png = readFileSync(file);
    expect(await changedShare(png, png)).toBe(0);
    // Re-quantizing a screenshot, as each run's save does, stays within the tolerance.
    const again = await sharp(png).png({ palette: true, quality: 80, effort: 1 }).toBuffer();
    expect(await changedShare(png, again)).toBeLessThanOrEqual(TOLERANCE);
  });
});
