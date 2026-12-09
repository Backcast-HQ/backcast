"use client";

import { cn } from "@backcast/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { isActive } from "../lib/nav.ts";

/** A client's pages, as a row of tabs that scrolls sideways on a phone. */
export function ClientTabs({ base }: { base: string }) {
  const pathname = usePathname();
  const tabs = [
    { href: base, label: "Overview", exact: true },
    { href: `${base}/efforts`, label: "Efforts" },
    { href: `${base}/engagements`, label: "Engagements" },
    { href: `${base}/connections`, label: "Connections" },
  ];
  return (
    <nav aria-label="Client" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-border">
        {tabs.map((tab) => {
          const active = isActive(pathname, tab);
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "-mb-px flex h-11 items-center border-b-2 px-3 text-sm",
                  active
                    ? "border-action font-semibold text-text"
                    : "border-transparent text-text-2 hover:text-text",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
