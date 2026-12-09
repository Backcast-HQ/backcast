"use client";

import { Alert, Button } from "@backcast/ui";
import { useActionState, useState } from "react";
import {
  removeConnectionAction,
  type RemoveConnectionState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts";

/**
 * Removes a connection and its data after a second, explicit click. The data can't stay without
 * its connection, so the button says both; turning "Load new data" off is the way to keep it.
 */
export function RemoveConnection({
  slug,
  brandId,
  connectionId,
  name,
}: {
  slug: string;
  brandId: string;
  connectionId: string;
  /** The account's name, so the control says which connection it removes. */
  name: string;
}) {
  const [state, action, pending] = useActionState<RemoveConnectionState, FormData>(
    removeConnectionAction,
    {},
  );
  // Held in state: React resets a form after its action, and a failed try must not tick this
  // again behind the person's back.
  const [removeLogins, setRemoveLogins] = useState(true);
  const id = `remove-${connectionId}`;
  return (
    <details className="group">
      <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">
          Remove…<span className="sr-only"> connection: {name}</span>
        </span>
        <span className="hidden group-open:inline">Cancel</span>
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-2">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="brandId" value={brandId} />
        <input type="hidden" name="connectionId" value={connectionId} />
        <p id={id} className="text-sm text-text-2">
          This deletes the connection and all the data it synced, from every report and dashboard,
          along with efforts found only in this account that are still as discovery left them. It
          can&apos;t be undone. To stop syncing but keep the data, turn off Load new data instead.
        </p>
        <label className="flex min-h-10 items-start gap-2.5 py-1 text-sm text-text">
          <input
            type="checkbox"
            name="removeLogins"
            checked={removeLogins}
            onChange={(e) => setRemoveLogins(e.target.checked)}
            className="size-5 shrink-0 accent-(--action)"
          />
          <span>
            Also delete its logins that no other connection uses, with their saved credentials. A
            login someone signed in with in the last hour stays, in case it&apos;s being used to
            connect another account.
          </span>
        </label>
        {state.error ? (
          <Alert tone="danger" role="alert">
            {state.error}
          </Alert>
        ) : null}
        <div>
          <Button type="submit" variant="danger" size="sm" disabled={pending} aria-describedby={id}>
            {pending ? "Removing…" : "Remove connection and its data"}
          </Button>
        </div>
      </form>
    </details>
  );
}
