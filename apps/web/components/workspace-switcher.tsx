import { Icon } from "@backcast/ui";
import Link from "next/link";
import type { MemberWorkspace } from "@backcast/db";
import { InitialsTile } from "./list.tsx";

/**
 * The current workspace at the top of the menu (kit: the brand tile in the sidebar). The name is
 * the card's headline, and the only words on it: it wraps to two lines, then ends in an ellipsis,
 * with the whole name in its title (on the name, not the link, so a screen reader doesn't hear it
 * twice), using the card's full width under a small header row (initials, the up-down chevron).
 * The card never shrinks, so a brand's menu, taller than the sidebar, can't squeeze the name out
 * of it (the sidebar scrolls instead). The card links
 * to the workspace list, to switch with more than one and to create another either way; the
 * chevron marks that, and its accessible name says so: "(switch workspace)", or "(workspace list)"
 * with only one.
 */
export function WorkspaceSwitcher({
  workspace,
  count,
  href,
}: {
  workspace: MemberWorkspace;
  count: number;
  /** The workspace list, on the shared host; null where there's none (a custom domain). */
  href: string | null;
}) {
  const card =
    "flex min-h-11 min-w-0 shrink-0 flex-col gap-1.5 rounded-md border border-border bg-surface px-2.5 py-2";
  const body = (
    <>
      <span className="flex items-center justify-between gap-2">
        <InitialsTile name={workspace.name} size={24} />
        {href === null ? null : (
          <Icon name="chevronsUpDown" size={16} className="shrink-0 text-muted" />
        )}
      </span>
      <span
        title={workspace.name}
        dir="auto"
        className="line-clamp-2 font-display text-[15px] leading-[1.3] font-bold tracking-[-0.01em] break-words"
      >
        {workspace.name}
      </span>
      {href === null ? null : (
        <span className="sr-only">{count > 1 ? "(switch workspace)" : "(workspace list)"}</span>
      )}
    </>
  );
  if (href === null) return <div className={card}>{body}</div>;
  return (
    <Link href={href} className={`${card} hover:bg-ghost-hover`}>
      {body}
    </Link>
  );
}
