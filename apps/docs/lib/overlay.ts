import { getSlugs, type VirtualFile } from "fumadocs-core/source";

/**
 * The slot in core's root meta.json where an overlay's sections join the sidebar. Fumadocs reads
 * "..." as "every top-level item not listed elsewhere". Core lists all of its own, so on its own the
 * slot is empty; a core page added at the top level but left out of meta.json shows up there.
 */
export const OVERLAY_SLOT = "...";

const ROOT_META = /^meta\.[a-z]+$/;

type MetaPages = { pages?: string[] | undefined };

/** The sidebar name of a file's top-level item: its folder, or a root page's file name. */
function topLevel(path: string): string {
  const [first = path] = path.split("/");
  return path.includes("/") ? first : first.replace(/\.[^.]+$/, "");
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
 * Throws when an overlay page would take a core page's URL, or an overlay item reuses the name of
 * one of core's top-level sections or pages, since one of them would otherwise disappear or show
 * twice without a word.
 */
export function mergeOverlay<F extends VirtualFile>(core: F[], overlay: F[]): F[] {
  if (overlay.length === 0) return core;

  const problems: string[] = [];

  const coreSlugs = new Map<string, string>();
  // Every top-level name in core: its sections and its root pages. A second item with one of these
  // names would show twice in the sidebar or hide core's.
  const coreNames = new Set<string>();
  for (const file of core) {
    if (file.type === "page") coreSlugs.set(slugOf(file), file.path);
    if (!(file.type === "meta" && ROOT_META.test(file.path))) coreNames.add(topLevel(file.path));
  }

  const overlayRoot = overlay.find((f) => f.type === "meta" && ROOT_META.test(f.path));
  const sections = new Set<string>();
  for (const file of overlay) {
    if (file === overlayRoot) continue;
    if (file.type === "page") {
      const taken = coreSlugs.get(slugOf(file));
      if (taken) {
        problems.push(
          `overlay page ${file.path} has the URL ${slugOf(file)}, which core's ${taken} already uses`,
        );
        continue;
      }
    }
    const name = topLevel(file.path);
    if (coreNames.has(name)) {
      problems.push(
        `overlay ${file.path} uses the name "${name}", which core's sidebar already has; put it in a folder of its own`,
      );
      continue;
    }
    sections.add(name);
  }

  const listed = (overlayRoot?.data as MetaPages | undefined)?.pages;
  for (const name of listed ?? []) {
    // "...name" pulls a folder's pages up and "!name" hides an item: neither may touch core's.
    const target = name.replace(/^(\.\.\.|!)/, "");
    if (coreNames.has(target)) {
      problems.push(
        `the overlay's root ${overlayRoot?.path} lists "${name}", which belongs to core`,
      );
    }
  }

  if (problems.length > 0) {
    throw new Error(
      `The docs overlay in content/overlay clashes with core's docs:\n- ${problems.join("\n- ")}`,
    );
  }

  const order = listed ?? [...sections].sort((a, b) => a.localeCompare(b));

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
