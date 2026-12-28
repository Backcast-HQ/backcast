"use client";

// Where keyboard focus goes when the page changes under it, so it's never left on <body>.
import { useLayoutEffect, useRef, type RefObject } from "react";

const FIELDS =
  'input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled)';
const CONTROLS = `a[href], button:not(:disabled), ${FIELDS}, summary, [tabindex]`;

export const shows = (el: Element) => el.getClientRects().length > 0;

function firstShown(within: Element, selector: string): HTMLElement | null {
  for (const el of within.querySelectorAll<HTMLElement>(selector)) if (shows(el)) return el;
  return null;
}

/** Focuses `el`, which needn't be a control: a heading, a message or a row becomes focusable. */
export function focusOn(el: HTMLElement, options?: FocusOptions): void {
  if (!el.matches(CONTROLS)) el.tabIndex = -1;
  el.focus(options);
}

export const focusIsLost = () =>
  !document.activeElement || document.activeElement === document.body;

/**
 * After a refused form: focuses its first field marked `aria-invalid` (or that group's first
 * control), or its `role="alert"` when none is marked. Does nothing without either, or when focus
 * has already moved somewhere else on the page.
 */
export function focusProblem(form: Element): void {
  if (!focusIsLost() && !form.contains(document.activeElement)) return;
  const invalid = firstShown(form, '[aria-invalid="true"]');
  const target = invalid
    ? invalid.matches(CONTROLS)
      ? invalid
      : (firstShown(invalid, CONTROLS) ?? invalid)
    : firstShown(form, '[role="alert"]');
  if (target) focusOn(target);
}

/**
 * `focusProblem` for a form that finds its own problems before sending anything. Call it from the
 * submit handler, once the state that shows them is set: it waits for them to be on the page.
 */
export function focusProblemNext(form: Element | null | undefined): void {
  if (form) requestAnimationFrame(() => focusProblem(form));
}

/**
 * Keeps focus with a control that's replaced in place, such as "Add a note" by its form, or
 * "Delete" by "Delete this note?". When `open` turns true, focus goes to the panel's first field,
 * or to the panel itself when it has a `tabIndex`: a question, read before its buttons, so a key
 * held down on Delete can't answer it. When it turns false, focus goes back to the opener, unless
 * it has already moved somewhere else.
 *
 * Set `opener` by hand to the button pressed when several open the same panel.
 */
export function useSwapFocus<
  Opener extends HTMLElement = HTMLButtonElement,
  Panel extends HTMLElement = HTMLElement,
>(open: boolean): { opener: RefObject<Opener | null>; panel: RefObject<Panel | null> } {
  const opener = useRef<Opener>(null);
  const panel = useRef<Panel>(null);
  const was = useRef(open);
  useLayoutEffect(() => {
    if (was.current === open) return;
    was.current = open;
    if (open) {
      const el = panel.current;
      if (el?.hasAttribute("tabindex")) el.focus();
      else if (el) (firstShown(el, FIELDS) ?? firstShown(el, CONTROLS))?.focus();
    } else if (focusIsLost() && opener.current?.isConnected) {
      opener.current.focus();
    }
  }, [open]);
  return { opener, panel };
}
