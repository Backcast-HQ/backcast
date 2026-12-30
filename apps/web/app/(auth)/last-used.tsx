"use client";

import { Badge } from "@backcast/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** The browser's own note of the button it used last: only which one, never the address (ADR 0065). */
const KEY = "backcast-last-sign-in";

export type LastWay = "google" | "microsoft" | "password";

/** What a button's `aria-describedby` names, so the mark is read out with it. */
export const lastUsedId = (way: LastWay) => `last-used-${way}`;

/**
 * Round a sign-in button: marks it "Last used" when it's the one this browser pressed last, and notes it
 * when its form is sent. The note is read once the page has loaded, since the server never has it.
 */
export function LastUsed({
  way,
  mark = true,
  children,
}: {
  way: LastWay;
  /** False only notes it: making an account isn't a button to find again. */
  mark?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState(false);
  useEffect(() => {
    try {
      setLast(window.localStorage.getItem(KEY) === way);
    } catch {
      // Storage can be kept from the page, in a private window say: nothing's marked.
    }
    const form = ref.current?.closest("form");
    const note = () => {
      try {
        window.localStorage.setItem(KEY, way);
      } catch {
        // Nor noted, and the sign-in goes on.
      }
    };
    form?.addEventListener("submit", note);
    return () => form?.removeEventListener("submit", note);
  }, [way]);
  return (
    <div ref={ref} className="relative">
      {children}
      <span
        id={lastUsedId(way)}
        className="pointer-events-none absolute -top-4 right-2.5 leading-none"
      >
        {last && mark ? <Badge className="bg-surface py-1 leading-none">Last used</Badge> : null}
      </span>
    </div>
  );
}
