import { Badge, cn, Icon } from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { initials } from "../lib/initials.ts";
import { platformMark } from "../lib/platform-marks.ts";
import { platformTile } from "../lib/platform-tiles.ts";

/** A neutral initials tile (kit: Sources), or one with a short label of its own. */
export function InitialsTile({
  name,
  label,
  size = 32,
}: {
  name: string;
  /** Up to four characters in place of the name's initials, such as a platform's "GA4". */
  label?: string | undefined;
  size?: number | undefined;
}) {
  const text = label ?? initials(name);
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-md bg-sunken font-mono font-semibold text-text-2",
        // Four characters fit the smallest tile a size down.
        Array.from(text).length > 3 ? "text-[10px]" : "text-xs",
      )}
    >
      {text}
    </span>
  );
}

/**
 * A platform's tile: its Simple Icons mark (lib/platform-marks.ts) on a white tile, the neutral file
 * icon for CSV and code icon for an HTTP request, or else its short label (lib/platform-tiles.ts),
 * which no other platform shares.
 * Always decorative: the platform's name is shown beside it.
 */
export function PlatformTile({
  provider,
  name,
  size,
}: {
  provider: string;
  name: string;
  size?: number | undefined;
}) {
  const side = size ?? 32;
  const glyph = Math.round(side * 0.6);
  if (provider === "csv" || provider === "http") {
    return (
      <span
        aria-hidden="true"
        data-platform-logo={provider}
        style={{ width: side, height: side }}
        className="flex shrink-0 items-center justify-center rounded-md bg-sunken text-text-2"
      >
        <Icon name={provider === "csv" ? "report" : "code"} size={glyph} />
      </span>
    );
  }
  const mark = platformMark(provider);
  if (!mark) return <InitialsTile name={name} label={platformTile(provider, name)} size={size} />;
  // A white tile in both themes, so a dark mark never disappears on the dark surface; never
  // recolored, except a mark too light for white, drawn on the tile its owner puts it on.
  return (
    <span
      aria-hidden="true"
      data-platform-logo={provider}
      style={{ width: side, height: side, background: mark.onTile?.background ?? "#FFFFFF" }}
      className="flex shrink-0 items-center justify-center rounded-md border border-border"
    >
      <svg
        width={glyph}
        height={glyph}
        viewBox="0 0 24 24"
        fill={mark.onTile?.fill ?? mark.hex}
        focusable="false"
        aria-hidden="true"
      >
        <path d={mark.path} />
      </svg>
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
