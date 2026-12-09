import { EFFORT_CHANNELS } from "@backcast/db";
import { Button } from "@backcast/ui";
import type { ReactNode } from "react";
import { CHANNEL_LABELS, scopeValue, type EffortScope, type EffortView } from "../lib/goals.ts";

const CONTROL =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text";

/** A label above its control. Named by `htmlFor`, so a select's name is its label alone. */
function Filter({
  id,
  label,
  wide,
  children,
}: {
  id: string;
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`flex min-w-0 flex-col gap-1 sm:w-44 ${wide ? "col-span-2" : ""}`}>
      <label htmlFor={id} className="text-xs text-text-2">
        {label}
      </label>
      {children}
    </div>
  );
}

/**
 * The effort list's filters, as a plain GET form: it works without JavaScript, and the URL it makes
 * can be shared. Two columns on a phone, with the button under them.
 */
export function EffortFilters({
  view,
  scope,
  engagements,
  assignTo,
}: {
  view: EffortView;
  scope: EffortScope;
  engagements: readonly { id: string; name: string; status: "active" | "archived" }[];
  /** The engagement picked in the bulk bar, kept when the filters change. */
  assignTo?: string | undefined;
}) {
  return (
    <form method="get" className="grid grid-cols-2 items-end gap-2.5 sm:flex sm:flex-wrap">
      {assignTo ? <input type="hidden" name="assign" value={assignTo} /> : null}
      <Filter id="filter-engagement" label="Engagement" wide>
        <select
          id="filter-engagement"
          name="engagement"
          defaultValue={scopeValue(scope)}
          className={CONTROL}
        >
          <option value="unassigned">Not in an engagement</option>
          <option value="all">Any engagement or none</option>
          {engagements.map((e) => (
            <option key={e.id} value={e.id}>
              {e.status === "archived" ? `${e.name} (archived)` : e.name}
            </option>
          ))}
        </select>
      </Filter>
      <Filter id="filter-channel" label="Channel">
        <select
          id="filter-channel"
          name="channel"
          defaultValue={view.channel ?? ""}
          className={CONTROL}
        >
          <option value="">Any channel</option>
          {EFFORT_CHANNELS.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABELS[c]}
            </option>
          ))}
        </select>
      </Filter>
      <Filter id="filter-status" label="Status">
        <select id="filter-status" name="status" defaultValue={view.status} className={CONTROL}>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
        </select>
      </Filter>
      <Filter id="filter-from" label="Running from">
        <input
          id="filter-from"
          type="date"
          name="from"
          defaultValue={view.from ?? ""}
          className={CONTROL}
        />
      </Filter>
      <Filter id="filter-to" label="Running to">
        <input
          id="filter-to"
          type="date"
          name="to"
          defaultValue={view.to ?? ""}
          className={CONTROL}
        />
      </Filter>
      <Button type="submit" variant="secondary" className="col-span-2 h-10 sm:w-auto">
        Show
      </Button>
    </form>
  );
}
