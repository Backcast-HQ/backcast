import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import {
  DOCS_SHOT_DIR,
  DOCS_VIEWPORTS,
  docsShotFile,
  docsShotFiles,
  saveDocsShot,
} from "../e2e/docs-shots.ts";

// The docs site's screenshots (e2e/docs-screenshots.spec.ts): the folder holds exactly the files
// the list names, each the size of its viewport and small enough to serve.
const MAX_BYTES = 150_000;

describe("docs screenshots", () => {
  it("names each screen at both widths in both themes", () => {
    expect(docsShotFile("overview", "phone", "dark")).toBe("overview-phone-dark.png");
    const files = docsShotFiles();
    expect(files).toHaveLength(new Set(files).size);
    expect(files.filter((f) => f.startsWith("targets-"))).toEqual([
      "targets-desktop-light.png",
      "targets-desktop-dark.png",
      "targets-phone-light.png",
      "targets-phone-dark.png",
    ]);
  });

  it("are all in the docs site's folder, and nothing else is", () => {
    const present = readdirSync(DOCS_SHOT_DIR).filter((f) => !f.startsWith("."));
    expect(present.sort()).toEqual(docsShotFiles().sort());
  });

  it("are each the first screenful of their width, and small", async () => {
    for (const file of docsShotFiles()) {
      const bytes = readFileSync(join(DOCS_SHOT_DIR, file));
      expect(bytes.length, file).toBeLessThan(MAX_BYTES);
      const { width, height, format } = await sharp(bytes).metadata();
      const expected = DOCS_VIEWPORTS[file.includes("-phone-") ? "phone" : "desktop"];
      expect({ file, format, width, height }).toEqual({ file, format: "png", ...expected });
    }
  });

  it("saves a screenshot as a smaller PNG that looks the same", async () => {
    const { width, height } = DOCS_VIEWPORTS.phone;
    // Bands of flat color with an edge between them, as a screen has.
    const raw = Buffer.alloc(width * height * 3);
    for (let i = 0; i < width * height; i++)
      raw.fill(i % width < 200 ? 0xf4 : 0x1f, i * 3, i * 3 + 3);
    const png = await sharp(raw, { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 0 })
      .toBuffer();
    const dir = mkdtempSync(join(tmpdir(), "docs-shots-"));
    await saveDocsShot(png, "sample.png", dir);
    const saved = readFileSync(join(dir, "sample.png"));
    rmSync(dir, { recursive: true, force: true });
    expect(saved.length).toBeLessThan(png.length / 10);
    const pixel = async (buf: Buffer, x: number) => [
      ...(await sharp(buf)
        .extract({ left: x, top: 10, width: 1, height: 1 })
        .removeAlpha()
        .raw()
        .toBuffer()),
    ];
    expect(await pixel(saved, 10)).toEqual(await pixel(png, 10));
    expect(await pixel(saved, 300)).toEqual(await pixel(png, 300));
  });
});
