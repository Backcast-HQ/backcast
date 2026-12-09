import Link from "next/link";
import type { MemberWorkspace } from "@backcast/db";
import { InitialsTile } from "./list.tsx";

/**
 * The current workspace at the top of the menu (kit: the brand tile in the sidebar). It links to
 * the workspace list: to switch, with more than one, and to create another either way.
 */
export function WorkspaceSwitcher({
  workspace,
  count,
  href,
}: {
  workspace: MemberWorkspace;
  count: number;
  /** The workspace list, on the shared host. */
  href: string;
}) {
  return (
    <Link
      href={href}
      className="flex min-h-11 items-center gap-2.5 rounded-md border border-border bg-surface px-2.5 py-1.5 hover:bg-ghost-hover"
    >
      <InitialsTile name={workspace.name} size={28} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[13px] font-semibold">{workspace.name}</span>
        <span className="text-[11px] text-muted">
          {count > 1 ? "Workspace · switch" : "Workspace · all workspaces"}
        </span>
      </span>
    </Link>
  );
}
