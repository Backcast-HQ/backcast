import { cn } from "@backcast/ui";
import Link from "next/link";

/**
 * A row of tabs that are links (kit: Tabs), each a page of its own, so the open one is
 * `aria-current="page"` rather than an ARIA tab. On a phone the row scrolls sideways rather than
 * wrap or squeeze, edge to edge.
 */
export function LinkTabs({
  label,
  items,
  current,
}: {
  /** What the row picks between, for a screen reader. */
  label: string;
  items: readonly { href: string; label: string }[];
  /** The open tab's href. */
  current: string | undefined;
}) {
  return (
    <nav aria-label={label} className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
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
