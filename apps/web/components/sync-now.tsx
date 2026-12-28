"use client";

import { Button, Icon } from "@backcast/ui";
import { syncNow } from "../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts";
import type { ActionResult } from "../lib/action-result.ts";
import { useFormAction } from "../lib/use-action.ts";

/**
 * Queues the connection's sync. Nothing else on the page changes, so a toast says it's queued, or
 * why it isn't. Queuing twice is safe: a connection has one sync waiting at most.
 */
export function SyncNow({
  slug,
  brandId,
  connectionId,
  name,
}: {
  slug: string;
  brandId: string;
  connectionId: string;
  /** The account's name, so each button says which connection it syncs. */
  name: string;
}) {
  const { state, pending, form } = useFormAction<ActionResult>(syncNow, {
    errors: "toast",
    repeatable: true,
  });
  return (
    <form {...form}>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        pending={pending}
        aria-label={`Sync now: ${name}`}
      >
        <Icon name="sync" size={14} />
        {pending ? "Queuing…" : "Sync now"}
      </Button>
      {state.error ? <noscript>{state.error}</noscript> : null}
    </form>
  );
}
