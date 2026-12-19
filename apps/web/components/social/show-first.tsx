"use client";

// A long ranked list shown by its first few (ADR 0052's Top posts): the rest are behind a real
// button that says how many there are, and revealing them moves focus to the first one shown, so a
// keyboard or screen reader carries on where the list grew.
import { Button } from "@backcast/ui";
import { Children, useEffect, useRef, useState, type ReactNode } from "react";

export function ShowFirst({
  first,
  noun,
  listLabel,
  children,
}: {
  first: number;
  /** What the items are, plural: "Show all 24 posts". */
  noun: string;
  listLabel: string;
  children: ReactNode;
}) {
  const items = Children.toArray(children);
  const [all, setAll] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const revealed = useRef(false);
  useEffect(() => {
    if (!all || !revealed.current) return;
    revealed.current = false;
    // The first item past the cut takes focus; -1 makes it focusable without being a tab stop.
    const next = list.current?.children[first] as HTMLElement | undefined;
    next?.setAttribute("tabindex", "-1");
    next?.focus();
  }, [all, first]);
  const shown = all ? items : items.slice(0, first);
  return (
    <div className="flex flex-col gap-3">
      <ol ref={list} aria-label={listLabel} className="flex flex-col divide-y divide-border">
        {shown}
      </ol>
      {!all && items.length > first ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="self-start"
          onClick={() => {
            revealed.current = true;
            setAll(true);
          }}
        >
          Show all {items.length} {noun}
        </Button>
      ) : null}
    </div>
  );
}
