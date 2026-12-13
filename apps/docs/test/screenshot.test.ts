import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PHONE_MAX_WIDTH,
  screenshotPictures,
  screenshotSrc,
} from "../components/screenshot-sources.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const CONTENT = join(root, "content/docs");
const PUBLIC = join(root, "public");

function mdxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? mdxFiles(join(dir, e.name))
      : e.name.endsWith(".mdx")
        ? [join(dir, e.name)]
        : [],
  );
}

/** A page's `<Screenshot … />` tags, failing when one isn't self-closing with quoted props. */
function matchAll(file: string): RegExpExecArray[] {
  const text = readFileSync(file, "utf8");
  const found = [...text.matchAll(/<Screenshot\b((?:[^>"]|"[^"]*")*)\/>/g)];
  expect(found.length, file).toBe(text.match(/<Screenshot\b/g)?.length ?? 0);
  return found;
}

/** Every `<Screenshot … />` in the docs, with its props. */
function uses(): { file: string; name: string | undefined; alt: string | undefined }[] {
  return mdxFiles(CONTENT).flatMap((file) =>
    matchAll(file).map((m) => {
      const props = m[1] ?? "";
      return {
        file: file.slice(CONTENT.length + 1),
        name: /\bname="([^"]*)"/.exec(props)?.[1],
        alt: /\balt="([^"]*)"/.exec(props)?.[1],
      };
    }),
  );
}

describe("<Screenshot>", () => {
  it("has a picture per theme, each the phone shot on a narrow screen", () => {
    expect(screenshotPictures("overview")).toEqual([
      {
        theme: "light",
        className: "tp-shot-light",
        phone: {
          media: `(max-width: ${PHONE_MAX_WIDTH}px)`,
          srcSet: "/screenshots/overview-phone-light.png",
          width: 375,
          height: 812,
        },
        desktop: { src: "/screenshots/overview-desktop-light.png", width: 1280, height: 800 },
      },
      {
        theme: "dark",
        className: "tp-shot-dark",
        phone: {
          media: `(max-width: ${PHONE_MAX_WIDTH}px)`,
          srcSet: "/screenshots/overview-phone-dark.png",
          width: 375,
          height: 812,
        },
        desktop: { src: "/screenshots/overview-desktop-dark.png", width: 1280, height: 800 },
      },
    ]);
  });

  it("shows the light shot by default and the dark one under .dark, at phone size below the breakpoint", () => {
    const css = readFileSync(join(root, "app/global.css"), "utf8").replace(/\s+/g, " ");
    expect(css).toContain(".tp-shot-dark, .dark .tp-shot-light { display: none; }");
    expect(css).toContain(".dark .tp-shot-dark { display: block; }");
    expect(css).toContain(`@media (max-width: ${PHONE_MAX_WIDTH}px) { .tp-shot img {`);
  });

  it("is used on the pages that need it, each with real alt text and every shot in public", () => {
    const found = uses();
    for (const page of ["how-to/reports.mdx", "how-to/connections.mdx", "how-to/targets.mdx"]) {
      expect(found.map((u) => u.file)).toContain(page);
    }
    for (const u of found) {
      expect(u.name, u.file).toMatch(/^[a-z][a-z-]*$/);
      // Says what the picture shows, not just its name.
      expect(u.alt?.length ?? 0, `${u.file}: ${u.name}`).toBeGreaterThan(40);
      for (const width of ["desktop", "phone"] as const) {
        for (const theme of ["light", "dark"] as const) {
          const file = join(PUBLIC, screenshotSrc(u.name ?? "", width, theme));
          expect(existsSync(file), file).toBe(true);
        }
      }
    }
  });
});
