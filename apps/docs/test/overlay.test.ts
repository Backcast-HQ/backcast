import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { frontmatter } from "fumadocs-core/content/md/frontmatter";
import type * as PageTree from "fumadocs-core/page-tree";
import { loader, type VirtualFile } from "fumadocs-core/source";
import { describe, expect, it } from "vitest";
import { mergeOverlay, OVERLAY_SLOT } from "../lib/overlay.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const CORE = join(root, "content/docs");
const FIXTURES = join(root, "test/fixtures");

/** A content folder as the virtual files fumadocs-mdx hands the loader: pages and meta.json files. */
function filesIn(dir: string): VirtualFile[] {
  const walk = (at: string): string[] =>
    readdirSync(at, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(join(at, e.name)) : [join(at, e.name)],
    );
  return walk(dir).flatMap((abs): VirtualFile[] => {
    const path = relative(dir, abs).split(sep).join("/");
    const text = readFileSync(abs, "utf8");
    if (path.endsWith(".mdx")) {
      const data = frontmatter(text).data as { title: string };
      return [{ type: "page", path, absolutePath: abs, data }];
    }
    if (path.endsWith(".json")) {
      return [{ type: "meta", path, absolutePath: abs, data: JSON.parse(text) as object }];
    }
    return [];
  });
}

function tree(files: VirtualFile[]): PageTree.Root {
  return loader({ baseUrl: "/", source: { files } }).getPageTree();
}

function names(nodes: PageTree.Node[]): string[] {
  return nodes.map((n) => (n.type === "separator" ? "---" : String(n.name)));
}

/** Core's root meta.json as it read before the overlay slot existed. */
function withoutSlot(files: VirtualFile[]): VirtualFile[] {
  return files.map((f) =>
    f.type === "meta" && f.path === "meta.json"
      ? {
          ...f,
          data: { ...f.data, pages: (f.data.pages ?? []).filter((p) => p !== OVERLAY_SLOT) },
        }
      : f,
  );
}

const core = filesIn(CORE);

describe("docs overlay", () => {
  it("leaves core's sidebar exactly as it was when there is no overlay", () => {
    const merged = tree(mergeOverlay(core, []));
    expect(merged).toEqual(tree(withoutSlot(core)));
    expect(names(merged.children)).toEqual([
      "Backcast documentation",
      "Get started",
      "Concepts",
      "Connectors",
      "How-to guides",
      "Metric reference",
      "Develop",
      "Roadmap",
    ]);
  });

  it("adds an overlay's section after core's sections and before Roadmap", () => {
    const merged = tree(mergeOverlay(core, filesIn(join(FIXTURES, "overlay"))));
    const top = names(merged.children);
    expect(top.slice(-3)).toEqual(["Develop", "Example", "Roadmap"]);

    const section = merged.children.find((n) => n.name === "Example");
    expect(section?.type).toBe("folder");
    if (section?.type !== "folder") return;
    // The section's own meta.json: its title, defaultOpen and page order.
    expect(section.defaultOpen).toBe(true);
    expect(section.index?.url).toBe("/x");
    expect(names(section.children)).toEqual(["Setup", "Billing"]);
  });

  it("orders overlay sections by the overlay's root meta.json", () => {
    const merged = tree(mergeOverlay(core, filesIn(join(FIXTURES, "overlay-ordered"))));
    expect(names(merged.children).slice(-4)).toEqual(["Develop", "Why", "Ex", "Roadmap"]);
  });

  it("fails when an overlay page takes a core page's URL", () => {
    const clash: VirtualFile = {
      type: "page",
      path: "roadmap.mdx",
      data: { title: "Roadmap" },
    };
    expect(() => mergeOverlay(core, [clash])).toThrow(
      /overlay page roadmap\.mdx has the URL \/roadmap, which core's roadmap\.mdx already uses/,
    );
  });

  it("fails when an overlay page in a folder group takes a core page's URL", () => {
    const clash: VirtualFile = {
      type: "page",
      path: "(host)/get-started/quick-start.mdx",
      data: { title: "Quick start" },
    };
    expect(() => mergeOverlay(core, [clash])).toThrow(/has the URL \/get-started\/quick-start/);
  });

  it.each([
    ["a folder named like a core section", "develop/hosting.mdx", "develop"],
    ["a folder named like a core root page", "roadmap/plans.mdx", "roadmap"],
    ["a root page named like a core section", "develop.mdx", "develop"],
    ["a folder named like core's home page", "index/foo.mdx", "index"],
  ])("fails on %s", (_, path, name) => {
    const clash: VirtualFile = { type: "page", path, data: { title: "Clash" } };
    expect(() => mergeOverlay(core, [clash])).toThrow(
      new RegExp(`overlay ${path.replace(".", "\\.")} uses the name "${name}"`),
    );
  });

  it.each(["develop", "...develop", "!roadmap"])(
    "fails when the overlay's root meta.json lists %s",
    (entry) => {
      const files: VirtualFile[] = [
        { type: "meta", path: "meta.json", data: { pages: ["x", entry] } },
        { type: "page", path: "x/index.mdx", data: { title: "Ex" } },
      ];
      expect(() => mergeOverlay(core, files)).toThrow(`lists "${entry}", which belongs to core`);
    },
  );

  it("lists a root overlay page under its file name, not its encoded URL", () => {
    const page: VirtualFile = { type: "page", path: "café.mdx", data: { title: "Café" } };
    const merged = tree(mergeOverlay(core, [page]));
    expect(names(merged.children).slice(-3)).toEqual(["Develop", "Café", "Roadmap"]);
  });
});
