import type { ReactNode } from "react";
import { setSwitch } from "../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts";
import { SwitchForm } from "./action-forms.tsx";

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
    brandId: string;
    connectionId: string;
    field: "enabled" | "inReports";
  };
}) {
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
        <SwitchForm
          action={setSwitch}
          fields={target}
          on={on}
          labelledBy={`${id}-label`}
          describedBy={`${id}-help`}
        />
      ) : (
        <span className="shrink-0 text-sm font-medium text-text-2">{on ? "On" : "Off"}</span>
      )}
    </div>
  );
}
