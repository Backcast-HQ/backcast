import type { ReactNode } from "react";
import { setSwitch } from "../app/(app)/w/[slug]/c/[clientId]/connections/actions.ts";

/**
 * One of a connection's on/off settings. People who may change it get a switch, a plain form
 * button that works without JavaScript; everyone else reads the setting as a word.
 */
export function ConnectionSwitch({
  id,
  label,
  help,
  on,
  editable,
  target,
}: {
  id: string;
  label: string;
  help: ReactNode;
  on: boolean;
  editable: boolean;
  target: {
    slug: string;
    clientId: string;
    connectionId: string;
    field: "enabled" | "inReports";
  };
}) {
  const word = on ? "On" : "Off";
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span id={`${id}-label`} className="text-sm font-medium">
          {label}
        </span>
        <span id={`${id}-help`} className="text-xs text-muted">
          {help}
        </span>
      </div>
      {editable ? (
        <form action={setSwitch} className="shrink-0">
          {Object.entries(target).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <button
            type="submit"
            role="switch"
            aria-checked={on}
            aria-labelledby={`${id}-label`}
            aria-describedby={`${id}-help`}
            name="value"
            value={on ? "off" : "on"}
            className="group flex min-h-10 items-center gap-2 rounded-md px-1 text-sm text-text-2"
          >
            <span
              aria-hidden="true"
              className={
                on
                  ? "flex h-6 w-10 items-center justify-end rounded-full bg-action p-0.5"
                  : "flex h-6 w-10 items-center justify-start rounded-full border border-border-strong bg-sunken p-0.5"
              }
            >
              <span className="size-5 rounded-full bg-surface shadow-sm" />
            </span>
            <span aria-hidden="true" className="w-6 text-left">
              {word}
            </span>
          </button>
        </form>
      ) : (
        <span className="shrink-0 text-sm font-medium text-text-2">{word}</span>
      )}
    </div>
  );
}
