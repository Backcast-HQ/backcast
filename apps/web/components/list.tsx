import { Badge, Icon } from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { initials } from "../lib/initials.ts";

/** A neutral initials tile (kit: Sources). */
export function InitialsTile({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className="flex shrink-0 items-center justify-center rounded-md bg-sunken font-mono text-xs font-semibold text-text-2"
    >
      {initials(name)}
    </span>
  );
}

/** A card of rows, one per item, each a tile, a name and a line of detail. */
export function LinkList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul
      aria-label={label}
      className="divide-y divide-sunken overflow-hidden rounded-lg border border-border bg-surface"
    >
      {children}
    </ul>
  );
}

export function LinkListItem({
  href,
  name,
  detail,
  tile,
  badge,
}: {
  /** Without one, the row is plain text: the page it would open doesn't exist yet. */
  href?: string;
  name: string;
  /** A short label beside the name, such as "Dashboard". */
  badge?: string | undefined;
  detail: ReactNode;
  /** The row's icon; its initials without one. */
  tile?: ReactNode;
}) {
  const body = (
    <>
      {tile ?? <InitialsTile name={name} />}
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{name}</span>
          {badge ? <Badge>{badge}</Badge> : null}
        </span>
        <span className="truncate text-xs text-muted">{detail}</span>
      </span>
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-canvas">
          {body}
          <Icon name="chevronRight" className="text-muted" />
        </Link>
      ) : (
        <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">{body}</div>
      )}
    </li>
  );
}
