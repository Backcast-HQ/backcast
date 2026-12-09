"use client";

import { Button, Icon } from "@backcast/ui";
import { useActionState } from "react";
import {
  syncNow,
  type SyncNowState,
} from "../app/(app)/w/[slug]/c/[clientId]/connections/actions.ts";

/** Queues the connection's sync. The answer is announced, since nothing else on the page changes. */
export function SyncNow({
  slug,
  clientId,
  connectionId,
  name,
}: {
  slug: string;
  clientId: string;
  connectionId: string;
  /** The account's name, so each button says which connection it syncs. */
  name: string;
}) {
  const [state, action, pending] = useActionState<SyncNowState, FormData>(syncNow, {});
  const id = `sync-${connectionId}`;
  return (
    <form action={action} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        disabled={pending}
        aria-label={`Sync now: ${name}`}
        aria-describedby={id}
      >
        <Icon name="sync" size={14} />
        {pending ? "Queuing…" : "Sync now"}
      </Button>
      <span id={id} role="status" className="text-xs text-text-2">
        {state.message}
      </span>
    </form>
  );
}
