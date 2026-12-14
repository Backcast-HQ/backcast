import { getSlugs, type VirtualFile } from "fumadocs-core/source";

/**
 * The slot in core's root meta.json where an overlay's sections join the sidebar. Fumadocs reads
 * "..." as "every top-level item not listed elsewhere", which is nothing in core on its own.
 */
export const OVERLAY_SLOT = "...";

const ROOT_META = /^meta\.[a-z]+$/;

type MetaPages = { pages?: string[] | undefined };

function topLevel(path: string): string {
  return path.split("/")[0] ?? path;
}

function slugOf(file: { path: string; slugs?: string[] }): string {
  return "/" + (file.slugs ?? getSlugs(file.path)).join("/");
}

/**
 * Merges a host's overlay content into core's docs, so one site serves both.
 *
 * Each overlay section is its own top-level folder with its own meta.json. The sections join the
 * root navigation at core's `"..."` slot (after core's sections, before Roadmap), in the order of
 * the overlay's root meta.json `pages` when it has one, alphabetically when it doesn't. With no
 * overlay files, core's files come back untouched.
 *
 * Throws when an overlay page would take a core page's URL, or an overlay folder reuses a core
 * section's name, since one of them would otherwise disappear without a word.
 */
export function mergeOverlay<F extends VirtualFile>(core: F[], overlay: F[]): F[] {
  if (overlay.length === 0) return core;

  const problems: string[] = [];

  const coreSlugs = new Map<string, string>();
  const coreSections = new Set<string>();
  for (const file of core) {
    if (file.type === "page") coreSlugs.set(slugOf(file), file.path);
    if (file.path.includes("/")) coreSections.add(topLevel(file.path));
  }

  const sections = new Set<string>();
  for (const file of overlay) {
    if (file.type === "page") {
      const taken = coreSlugs.get(slugOf(file));
      if (taken) {
        problems.push(
          `overlay page ${file.path} has the URL ${slugOf(file)}, which core's ${taken} already uses`,
        );
        continue;
      }
    }
    if (file.type === "meta" && ROOT_META.test(file.path)) continue;
    const name = file.path.includes("/") ? topLevel(file.path) : getSlugs(file.path)[0];
    if (!name) continue;
    if (file.path.includes("/") && coreSections.has(name)) {
      problems.push(
        `overlay folder ${name}/ has the same name as core's ${name}/ section; give it its own folder`,
      );
      continue;
    }
    sections.add(name);
  }

  if (problems.length > 0) {
    throw new Error(
      `The docs overlay in content/overlay clashes with core's docs:\n- ${[...new Set(problems)].join("\n- ")}`,
    );
  }

  const overlayRoot = overlay.find((f) => f.type === "meta" && ROOT_META.test(f.path));
  const order =
    (overlayRoot?.data as MetaPages | undefined)?.pages ??
    [...sections].sort((a, b) => a.localeCompare(b));

  const merged = core.map((file) => {
    if (file.type !== "meta" || !ROOT_META.test(file.path)) return file;
    const pages = (file.data as MetaPages).pages;
    if (!pages) return file;
    const slot = pages.indexOf(OVERLAY_SLOT);
    const at = slot === -1 ? pages.length : slot;
    const next = [...pages.slice(0, at), ...order, ...pages.slice(slot === -1 ? at : at + 1)];
    return { ...file, data: { ...file.data, pages: next } };
  });

  return [...merged, ...overlay.filter((f) => f !== overlayRoot)];
}
