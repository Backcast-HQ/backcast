"use client";

import { cn, Icon } from "@backcast/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeHref, type NavItem } from "../lib/nav.ts";

export function NavLinks({ items, label }: { items: readonly NavItem[]; label: string }) {
  const current = activeHref(usePathname(), items);
  return (
    <nav aria-label={label} className="text-sm">
      <NavItems items={items} current={current} />
    </nav>
  );
}

/** A run of menu links; `current` is the one for this page (`activeHref`). */
export function NavItems({
  items,
  current,
}: {
  items: readonly NavItem[];
  current: string | undefined;
}) {
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item, i) => {
        const active = !item.host && item.href === current;
        const className = cn(
          "flex h-11 items-center gap-2.5 rounded-sm px-2.5 lg:h-[38px]",
          active
            ? "bg-nav-active font-semibold text-nav-active-text"
            : "text-text-2 hover:bg-ghost-hover",
        );
        // A host's link goes to its own pages, which the client router doesn't know.
        return (
          <li key={item.host ? `host-${i}` : item.href}>
            {item.host ? (
              <a href={item.href} className={className}>
                <Icon name={item.icon} />
                {item.label}
              </a>
            ) : (
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={className}
              >
                <Icon name={item.icon} />
                {item.label}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
