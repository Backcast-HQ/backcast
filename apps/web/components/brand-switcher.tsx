"use client";

import { cn, Icon } from "@backcast/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { matchesBrand, type NavBrand } from "../lib/brand-nav.ts";
import { InitialsTile } from "./list.tsx";

/**
 * The menu's brand switcher: a button showing the brand open (or "Choose a brand"), which opens a
 * search box over the workspace's brands (an ARIA combobox and its listbox) and a link to them
 * all. Type to narrow, arrows to move, Enter to open, Escape to close. Choosing a brand calls
 * `hrefFor` for where to go, so the menu can keep you on the same page.
 */
export function BrandSwitcher({
  brands,
  current,
  hrefFor,
  allHref,
}: {
  brands: readonly NavBrand[];
  current: NavBrand | undefined;
  hrefFor: (brand: NavBrand) => string;
  /** The workspace's brand list. */
  allHref: string;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const shown = brands.filter((b) => matchesBrand(b, query));
  const activeBrand = shown[Math.min(active, shown.length - 1)];
  const optionId = (b: NavBrand) => `${id}-option-${b.id}`;

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open || !activeBrand) return;
    document.getElementById(optionId(activeBrand))?.scrollIntoView({ block: "nearest" });
  });

  const show = () => {
    setQuery("");
    setActive(
      Math.max(
        0,
        brands.findIndex((b) => b.id === current?.id),
      ),
    );
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const choose = (brand: NavBrand) => {
    close(true);
    if (brand.id !== current?.id) router.push(hrefFor(brand));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const last = shown.length - 1;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActive((i) => (i >= last ? 0 : i + 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((i) => (i <= 0 ? last : i - 1));
        break;
      case "Enter":
        e.preventDefault();
        if (activeBrand) choose(activeBrand);
        break;
      case "Escape":
        // Closes the list, not the phone menu around it.
        e.preventDefault();
        e.stopPropagation();
        close(true);
        break;
    }
  };

  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      className="flex flex-col gap-1.5"
      onBlur={(e) => {
        // Closes when focus leaves the switcher, but not when it moves inside it.
        if (open && !e.currentTarget.contains(e.relatedTarget)) close(false);
      }}
    >
      <span id={`${id}-label`} className="label-mono px-2.5">
        Brand
      </span>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        // While open, a press keeps focus in the search box, so it closes the list once (on the
        // click) rather than on blur and then opening it again.
        onMouseDown={(e) => {
          if (open) e.preventDefault();
        }}
        onClick={() => (open ? close(true) : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show();
          }
        }}
        className="flex min-h-11 items-center gap-2.5 rounded-md border border-border bg-surface px-2.5 py-1.5 text-left hover:bg-ghost-hover"
      >
        {current ? <InitialsTile name={current.name} size={28} /> : null}
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-[13px]",
            current ? "font-semibold" : "text-text-2",
          )}
        >
          {current ? current.name : "Choose a brand"}
        </span>
        <Icon name="chevronsUpDown" size={16} className="shrink-0 text-muted" />
      </button>
      {open ? (
        <div
          id={`${id}-panel`}
          // A press anywhere in the panel but the search box keeps focus there. Safari and Firefox
          // on macOS don't focus a clicked link, so without this the box's blur would close the
          // panel before a click on All brands lands.
          onMouseDown={(e) => {
            if (e.target !== input.current) e.preventDefault();
          }}
          className="flex flex-col gap-1 rounded-md border border-border bg-surface p-1.5"
        >
          <input
            ref={input}
            type="text"
            role="combobox"
            aria-label="Search brands"
            aria-expanded={shown.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={activeBrand ? optionId(activeBrand) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search brands"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="h-10 w-full rounded-sm border border-border bg-canvas px-2.5 text-sm placeholder:text-muted"
          />
          <ul
            id={`${id}-list`}
            role="listbox"
            aria-label="Brands"
            hidden={shown.length === 0}
            className="flex max-h-64 flex-col gap-0.5 overflow-y-auto"
          >
            {shown.map((b) => {
              const selected = b.id === current?.id;
              return (
                <li
                  key={b.id}
                  id={optionId(b)}
                  role="option"
                  aria-selected={selected}
                  // Keeps focus in the search box, so the click doesn't close the list first.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(b)}
                  onMouseMove={() => setActive(shown.indexOf(b))}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-sm lg:min-h-9",
                    b === activeBrand ? "bg-ghost-hover" : null,
                    selected ? "font-semibold" : "text-text-2",
                  )}
                >
                  <span className="min-w-0 flex-1 break-words">{b.name}</span>
                  {selected ? (
                    <Icon name="check" size={16} className="shrink-0 text-action" />
                  ) : null}
                </li>
              );
            })}
          </ul>
          {shown.length === 0 ? (
            <p role="status" className="px-2.5 py-2 text-sm text-muted">
              {brands.length === 0 ? "No brands yet." : "No brand matches."}
            </p>
          ) : null}
          <Link
            href={allHref}
            onClick={() => setOpen(false)}
            className="flex min-h-11 items-center gap-2 rounded-sm border-t border-border px-2.5 pt-1 text-sm text-text-2 hover:bg-ghost-hover lg:min-h-9"
          >
            All brands
            <Icon name="chevronRight" size={16} className="ml-auto text-muted" />
          </Link>
        </div>
      ) : null}
    </div>
  );
}
