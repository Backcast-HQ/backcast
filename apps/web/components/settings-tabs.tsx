"use client";

import { cn } from "@backcast/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeHref, type NavItem } from "../lib/nav.ts";

/**
 * The workspace's Settings pages as a row of tabs (kit: Tabs), the same links as a report's tabs.
 * On a phone the row scrolls sideways rather than wrap or squeeze, edge to edge.
 */
export function SettingsTabs({ items }: { items: readonly NavItem[] }) {
  const current = activeHref(usePathname(), items);
  return (
    <nav aria-label="Settings" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-border">
        {items.map((item) => {
          const active = item.href === current;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px flex h-11 items-center border-b-2 px-3 text-sm whitespace-nowrap",
                  active
                    ? "border-action font-semibold text-text"
                    : "border-transparent text-text-2 hover:text-text",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
