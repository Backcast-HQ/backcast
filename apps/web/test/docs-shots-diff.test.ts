import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { changedFiles, changedPixels, TOLERANCE } from "../e2e/docs-shots-diff.ts";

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
    expect(await changedPixels(await picture(10), await picture(10))).toBe(0);
    expect(await changedPixels(await picture(0), await picture(0, { background: 0xf0 }))).toBe(0);
  });

  it("counts the share of pixels that changed, and a new size as all of them", async () => {
    expect(await changedPixels(await picture(0), await picture(100))).toBe(100);
    expect(await changedPixels(await picture(0), await picture(0, { width: W + 1 }))).toBe(
      (W + 1) * H,
    );
  });

  it("keeps a file only when it changed beyond the tolerance, or is new", async () => {
    const within = TOLERANCE;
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

  it("counts a changed digit of text as a change", async () => {
    // A 7 by 10 pixel glyph, about the size of a digit in the app's body text.
    const raw = Buffer.alloc(W * H * 3, 0xf4);
    for (let y = 0; y < 10; y++) raw.fill(0x10, (y * W + 20) * 3, (y * W + 27) * 3);
    const digit = await sharp(raw, { raw: { width: W, height: H, channels: 3 } })
      .png()
      .toBuffer();
    expect(await changedPixels(await picture(0), digit)).toBeGreaterThan(TOLERANCE);
  });
});
