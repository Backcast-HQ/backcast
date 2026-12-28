"use client";

import { useEffect } from "react";
import { focusIsLost, focusOn, shows } from "./focus.ts";

const HEADINGS = "h1, h2, h3, h4";

/** The last heading shown before a spot in the page: the one someone who was there was under. */
function headingBefore(within: Element, spot: Node, inSpot: boolean): HTMLElement | undefined {
  // `spot` is what sat just before the part that went, so a heading in it counts (`inSpot`), or
  // else what held that part, so only a heading before it does.
  const mask =
    Node.DOCUMENT_POSITION_PRECEDING | (inSpot ? Node.DOCUMENT_POSITION_CONTAINED_BY : 0);
  return [...within.querySelectorAll<HTMLElement>(HEADINGS)]
    .filter((h) => shows(h) && (h === spot || (spot.compareDocumentPosition(h) & mask) !== 0))
    .at(-1);
}

/**
 * The net under everything else that moves focus: when the focused control is taken off the page
 * and nothing else took focus (a row removed from a list, a card deleted, a bar that goes once
 * saved), focus goes to the row beside it, or else to the heading above where it was. When what's
 * focused is moved instead, it's kept in view. One for the whole app, in the root layout. A move to
 * another page is left to the router.
 */
export function FocusKeeper(): null {
  useEffect(() => {
    // The control focused last and what was around it: once it's off the page, its own parents
    // reach only as far as what went with it.
    let last: { el: HTMLElement; around: Element[]; keyboard: boolean; path: string } | null = null;
    const note = (e: FocusEvent) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      const around: Element[] = [];
      for (let up = el.parentElement; up; up = up.parentElement) around.push(up);
      last = { el, around, keyboard: el.matches(":focus-visible"), path: location.pathname };
    };
    const observer = new MutationObserver((records) => {
      if (!last) return;
      const { el, around, keyboard, path } = last;
      if (el.isConnected) {
        // Moved, not removed (a revoked link sorts below the live ones): the page follows it.
        if (!records.some((r) => [...r.removedNodes].some((n) => n.contains(el)))) return;
        if (focusIsLost()) el.focus({ preventScroll: true });
        if (document.activeElement === el) el.scrollIntoView({ block: "nearest" });
        return;
      }
      last = null;
      if (!focusIsLost() || location.pathname !== path) return;
      const kept = around.find((a) => a.isConnected);
      const within = kept?.closest("dialog, main");
      if (!kept || !within) return;
      const gone = records.find((r) => [...r.removedNodes].some((n) => n.contains(el)));
      const beside = [gone?.nextSibling, gone?.previousSibling].map((n) =>
        n instanceof Element && n.isConnected && shows(n) ? n : undefined,
      );
      const wasRow =
        gone !== undefined &&
        [...gone.removedNodes].some((n) => n instanceof Element && n.matches("li, tr"));
      const before = gone?.previousSibling?.isConnected ? gone.previousSibling : null;
      const target =
        (wasRow ? (beside[0] ?? beside[1]) : undefined) ??
        headingBefore(within, before ?? kept, before !== null) ??
        [...within.querySelectorAll(HEADINGS)].find(shows) ??
        within;
      // Someone using a pointer isn't scrolled away from where they pressed.
      if (target instanceof HTMLElement) focusOn(target, { preventScroll: !keyboard });
    });
    document.addEventListener("focusin", note);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener("focusin", note);
      observer.disconnect();
    };
  }, []);
  return null;
}
