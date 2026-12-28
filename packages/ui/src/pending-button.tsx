"use client";

import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react";
import { focusProblem } from "./focus.ts";

/**
 * A button that never drops keyboard focus by turning off. A browser takes focus from an element
 * that becomes `disabled`, which sends whoever pressed it back to the top of the page. So:
 *
 * - `pending` (its press is on its way) makes it `aria-disabled` instead. It keeps focus and refuses
 *   every press until the answer comes. That covers Enter in its form's fields too, which a browser
 *   sends as a press of the form's submit button. Once the answer is in, a form's button takes focus
 *   to what was refused (`focusProblem`).
 * - `disabled` while it has focus (Move earlier, once it's first) is `aria-disabled` the same way,
 *   until focus moves on.
 *
 * Unstyled: `Button` is this with the kit's look.
 */
export function PendingButton({
  pending = false,
  disabled = false,
  onClick,
  onFocus,
  onBlur,
  type,
  ref,
  ...props
}: ComponentProps<"button"> & { pending?: boolean | undefined }) {
  const button = useRef<HTMLButtonElement>(null);
  const attach = useCallback(
    (el: HTMLButtonElement | null) => {
      button.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );
  const [focused, setFocused] = useState(false);
  const was = useRef(pending);
  useEffect(() => {
    if (was.current && !pending && button.current?.form) focusProblem(button.current.form);
    was.current = pending;
  }, [pending]);
  const held = pending || (disabled && focused);
  return (
    <button
      type={type ?? "button"}
      {...props}
      ref={attach}
      disabled={disabled && !held}
      {...(held ? { "aria-disabled": true } : {})}
      onFocus={(e) => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocused(false);
        onBlur?.(e);
      }}
      onClick={(e) => {
        if (held) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        onClick?.(e);
      }}
    />
  );
}
