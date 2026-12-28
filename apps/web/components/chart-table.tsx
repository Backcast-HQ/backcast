import { cn } from "@backcast/ui";

/**
 * Ends a chart's name (its `aria-label`) when a `ChartTable` of the same numbers is under it. Laid
 * out for paper (ADR 0059) the closed table is left out, so the name doesn't point to one.
 */
export const inTable = (paper = false): string =>
  paper ? "" : " The same numbers are in the table below.";

/**
 * The numbers a chart draws, for screen readers, the keyboard and anyone who wants them: a table,
 * folded away under it. Every chart has one, or a list beside it that gives each value.
 */
export function ChartTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: string[][];
}) {
  return (
    <details className="text-xs text-text-2 print:hidden">
      <summary className="cursor-pointer py-1">Show as a table</summary>
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={caption}>
        <table className="w-full text-left">
          <thead>
            <tr>
              {head.map((h, i) => (
                <th
                  key={i}
                  scope="col"
                  className={cn("py-1 font-medium", i > 0 && "pl-2 text-right")}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, n) => (
              <tr key={n} className="border-t border-sunken">
                {r.map((cell, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className="py-1 font-normal">
                      {cell}
                    </th>
                  ) : (
                    <td key={i} className="tabular py-1 pl-2 text-right font-mono">
                      {cell}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
