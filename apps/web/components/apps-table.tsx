"use client";

import { Badge, Icon } from "@backcast/ui";
import { useEffect, useState, type ReactNode } from "react";
import type { AppsRowStatus } from "../lib/app-rows.ts";
import { PlatformTile } from "./list.tsx";

export interface AppsTableRow {
  /** Unique on the page: the row's button is `<id>-heading`, its panel `<id>-panel`. */
  id: string;
  name: string;
  /** Whose logo or label its tile shows (`PlatformTile`). */
  tile: string;
  /** The connectors it covers, as a line under the name. */
  detail: string;
  status: AppsRowStatus;
  /** What opens under the row: its apps and how to add one, rendered on the server. */
  panel: ReactNode;
}

/**
 * The Apps page's table: a row per platform, each a disclosure button (WAI-ARIA accordion) that
 * opens its panel. Any number can be open at once. A link to `#<id>` opens that row.
 */
export function AppsTable({ rows }: { rows: readonly AppsTableRow[] }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  // By the ids, not the rows: the server sends new rows after every change.
  const ids = rows.map((r) => r.id).join(" ");
  useEffect(() => {
    const opened = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!ids.split(" ").includes(id)) return;
      setOpen((now) => new Set(now).add(id));
      document.getElementById(`${id}-heading`)?.scrollIntoView({ block: "start" });
    };
    opened();
    window.addEventListener("hashchange", opened);
    return () => window.removeEventListener("hashchange", opened);
  }, [ids]);
  const toggle = (id: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface">
      <div
        aria-hidden="true"
        className="hidden border-b border-border bg-canvas px-4 py-2 text-xs font-semibold text-muted sm:flex sm:items-center sm:justify-between"
      >
        <span>Platform</span>
        <span className="pr-8">Status</span>
      </div>
      <ul aria-label="Platforms" className="divide-y divide-border">
        {rows.map((row) => {
          const expanded = open.has(row.id);
          return (
            <li key={row.id}>
              {/* The button's ::after covers the row, so a click anywhere on it opens the panel,
                  while its name stays the platform's alone. */}
              <div className="relative flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-canvas has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-action">
                <PlatformTile provider={row.tile} name={row.name} />
                <div className="flex min-w-0 flex-1 flex-col gap-px">
                  <h2>
                    <button
                      type="button"
                      id={`${row.id}-heading`}
                      aria-expanded={expanded}
                      aria-controls={`${row.id}-panel`}
                      aria-describedby={`${row.id}-detail ${row.id}-status`}
                      onClick={() => toggle(row.id)}
                      className="text-left font-display text-base font-bold after:absolute after:inset-0 focus-visible:outline-none"
                    >
                      {row.name}
                    </button>
                  </h2>
                  <span id={`${row.id}-detail`} className="text-xs text-muted">
                    {row.detail}
                  </span>
                </div>
                <Badge id={`${row.id}-status`} tone={row.status.tone} className="whitespace-nowrap">
                  {row.status.label}
                </Badge>
                <Icon
                  name="chevronDown"
                  className={`shrink-0 text-muted transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}
                />
              </div>
              <div
                id={`${row.id}-panel`}
                role="region"
                aria-labelledby={`${row.id}-heading`}
                hidden={!expanded}
                className="border-t border-sunken px-4 py-4 sm:pl-[60px]"
              >
                {row.panel}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
