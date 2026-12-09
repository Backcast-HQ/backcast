import { Button } from "@backcast/ui";
import { COMPARES, RANGES, type OverviewView } from "../lib/overview.ts";

const SELECT =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text";
const LABEL = "flex min-w-0 flex-col gap-1 text-xs text-text-2 sm:w-48";

/**
 * The range and comparison, as a plain GET form: it works without JavaScript, and the URL it
 * makes can be shared. Two columns on a phone, with the button under them.
 */
export function ViewControls({ view }: { view: OverviewView }) {
  return (
    <form method="get" className="grid grid-cols-2 items-end gap-2.5 sm:flex sm:flex-wrap">
      {view.metric ? <input type="hidden" name="metric" value={view.metric} /> : null}
      <label className={LABEL}>
        Dates
        <select name="range" defaultValue={view.range} className={SELECT}>
          {Object.entries(RANGES).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className={LABEL}>
        Compare with
        <select name="compare" defaultValue={view.compare} className={SELECT}>
          {Object.entries(COMPARES).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" variant="secondary" className="col-span-2 h-10 sm:w-auto">
        Show
      </Button>
    </form>
  );
}
