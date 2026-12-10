import { Button } from "@backcast/ui";
import type { ReactNode } from "react";
import { monthLabel, type ReportView } from "../lib/report.ts";
import { PrintButton } from "./print-button.tsx";

const SELECT =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text";

/**
 * The month and whether internal targets show, as a plain GET form, so a report's URL can be
 * shared; and the print button. None of it prints.
 */
export function ReportControls({
  view,
  months,
  locale,
  share,
  internalChoice = true,
}: {
  view: ReportView;
  months: readonly string[];
  locale?: string | undefined;
  /** The Share button, when share links are on. */
  share?: ReactNode;
  /** Offer "Include internal targets"; never on a shared page, where only shared ones show. */
  internalChoice?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-2.5 print:hidden">
      <form method="get" className="flex flex-wrap items-end gap-2.5">
        <label className="flex min-w-0 flex-col gap-1 text-xs text-text-2 sm:w-48">
          Month
          <select name="month" defaultValue={view.month} className={SELECT}>
            {months.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m, locale)}
              </option>
            ))}
          </select>
        </label>
        {internalChoice ? (
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="internal"
              value="1"
              defaultChecked={view.internal}
              className="size-5 accent-(--action)"
            />
            Include internal targets
          </label>
        ) : null}
        <Button type="submit" variant="secondary" className="h-10">
          Show
        </Button>
      </form>
      {share}
      <PrintButton />
    </div>
  );
}
