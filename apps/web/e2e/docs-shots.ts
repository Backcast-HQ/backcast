import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

// The screens the docs site shows (apps/docs, the `<Screenshot>` component), taken from the demo
// workspace by e2e/docs-screenshots.spec.ts. Each is saved four times, as
// `<name>-<desktop|phone>-<light|dark>.png`, into the docs site's own folder. docs/screenshots is
// something else: the evidence UI PRs carry.

export const DOCS_SHOT_DIR = fileURLToPath(
  new URL("../../docs/public/screenshots/", import.meta.url),
);

/** The screens, by the name the docs use for them. */
export const DOCS_SHOTS = [
  "overview",
  "report",
  "report-builder",
  "connections",
  "engagements",
  "targets",
  "efforts",
  "members",
  "assistant",
] as const;
export type DocsShot = (typeof DOCS_SHOTS)[number];

export const DOCS_WIDTHS = ["desktop", "phone"] as const;
export const DOCS_THEMES = ["light", "dark"] as const;
export type DocsWidth = (typeof DOCS_WIDTHS)[number];
export type DocsTheme = (typeof DOCS_THEMES)[number];

/** The viewport each width is taken at: the first screenful, so every picture is the same size. */
export const DOCS_VIEWPORTS: Record<DocsWidth, { width: number; height: number }> = {
  desktop: { width: 1280, height: 800 },
  phone: { width: 375, height: 812 },
};

export function docsShotFile(name: DocsShot, width: DocsWidth, theme: DocsTheme): string {
  return `${name}-${width}-${theme}.png`;
}

/** Every file the folder should hold, in a stable order. */
export function docsShotFiles(): string[] {
  return DOCS_SHOTS.flatMap((name) =>
    DOCS_WIDTHS.flatMap((width) => DOCS_THEMES.map((theme) => docsShotFile(name, width, theme))),
  );
}

/**
 * Writes a screenshot as a small PNG: quantized to a palette, which an app's flat colors survive,
 * at the highest compression. A screen's PNG straight from the browser is several times larger.
 */
export async function saveDocsShot(png: Buffer, file: string, dir = DOCS_SHOT_DIR): Promise<void> {
  const small = await sharp(png)
    .png({ palette: true, quality: 90, effort: 10, compressionLevel: 9 })
    .toBuffer();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, file), small);
}
