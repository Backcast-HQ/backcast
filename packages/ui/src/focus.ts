"use client";

// Where keyboard focus goes when the page changes under it, so it's never left on <body>.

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
