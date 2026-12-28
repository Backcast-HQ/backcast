"use client";

// A long ranked list shown by its first few (ADR 0052's Top posts): the rest are behind a real
// button that says how many there are, and revealing them moves focus to the first one shown, so a
// keyboard or screen reader carries on where the list grew. The button sends a plain GET form that
// asks for the page with every item, so it works from the moment it shows; once the page's script
// has loaded, the items it already has are shown in place instead.
import { Button } from "@backcast/ui";
import { Children, useEffect, useRef, useState, type ReactNode } from "react";

export function ShowFirst({
  first,
  noun,
  listLabel,
  param,
  kept,
  startAll,
  moreId,
  children,
}: {
  first: number;
  /** What the items are, plural: "Show all 24 posts". */
  noun: string;
  listLabel: string;
  /** The page's parameter that asks for every item, as "all". */
  param: string;
  /** The page's other parameters, to keep. */
  kept: Readonly<Record<string, string | undefined>>;
  /** The address asked for every item. */
  startAll: boolean;
  /** The id of the first item past the cut, focusable, where the browser goes when it asks. */
  moreId: string;
  children: ReactNode;
}) {
  const items = Children.toArray(children);
  const [all, setAll] = useState(startAll);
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
        <form
          method="get"
          action={`#${moreId}`}
          onSubmit={(e) => {
            e.preventDefault();
            revealed.current = true;
            setAll(true);
          }}
        >
          {Object.entries(kept).map(([name, value]) =>
            value === undefined || name === param ? null : (
              <input key={name} type="hidden" name={name} value={value} />
            ),
          )}
          <Button type="submit" name={param} value="all" variant="secondary" size="sm">
            Show all {items.length} {noun}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
