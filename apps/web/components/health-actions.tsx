"use client";

import { useState, type ReactNode } from "react";

/**
 * One Health row and its actions. The Actions button opens them in a full-width row of their own
 * under the data row, so they never widen the last column (a phone's table would scroll sideways).
 * A client element because the open state lives here; it survives the refresh a pause or sync
 * causes, since the same row stays mounted. The actions stay rendered while closed, only hidden,
 * so they need JavaScript to reach; each one is also on the brand's Connections page.
 */
export function HealthRow({
  id,
  name,
  columns,
  cells,
  children,
}: {
  /** Unique within the page: the actions row's id is built from it. */
  id: string;
  /** The connection's name, so each button says which row it opens. */
  name: string;
  /** How many columns the table has, so the actions row spans them all. */
  columns: number;
  /** The data row's cells, before the Actions cell. */
  cells: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panel = `${id}-actions`;
  return (
    <>
      <tr className="border-t border-sunken align-top">
        {cells}
        <td className="px-2 py-2 sm:px-3">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            aria-label={`Actions: ${name}`}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex min-h-10 cursor-pointer items-center text-sm whitespace-nowrap text-action underline-offset-2 hover:underline aria-expanded:font-semibold aria-expanded:underline"
          >
            Actions
          </button>
        </td>
      </tr>
      <tr id={panel} hidden={!open}>
        <td colSpan={columns} className="px-2 pt-1 pb-4 sm:px-3">
          {/* Named, since this row has no header of its own: its switch says only "Load new data". */}
          <div role="group" aria-label={`Actions: ${name}`} className="flex flex-col gap-3">
            {children}
          </div>
        </td>
      </tr>
    </>
  );
}
