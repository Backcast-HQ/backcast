import { Alert } from "@backcast/ui";
import type { ReadOnly } from "../lib/workspace-access.ts";

/**
 * Above every page of a workspace a host has made read only: the host's message, and its link
 * (already checked as safe) as a plain link, since it may lead to the host's own pages.
 */
export function ReadOnlyBanner({ access }: { access: ReadOnly }) {
  return (
    <Alert tone="warning" role="status" aria-label="Read only">
      {access.message}
      {access.action ? (
        <>
          {" "}
          <a href={access.action.href} className="font-semibold underline">
            {access.action.label}
          </a>
        </>
      ) : null}
    </Alert>
  );
}
