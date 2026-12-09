"use client";

import { cn, Icon } from "@backcast/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { activeHref, type NavItem } from "../lib/nav.ts";

export function NavLinks({ items, label }: { items: readonly NavItem[]; label: string }) {
  const current = activeHref(usePathname(), items);
  return (
    <nav aria-label={label} className="flex flex-col gap-0.5 text-sm">
      {items.map((item) => {
        const active = item.href === current;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex h-11 items-center gap-2.5 rounded-sm px-2.5 lg:h-[38px]",
              active
                ? "bg-nav-active font-semibold text-nav-active-text"
                : "text-text-2 hover:bg-ghost-hover",
            )}
          >
            <Icon name={item.icon} />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
