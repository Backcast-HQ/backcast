"use client";

import { Button, Icon, useToast } from "@backcast/ui";
import { useActionState, useEffect } from "react";
import {
  syncNow,
  type SyncNowState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts";

/**
 * Queues the connection's sync. The answer is announced, since nothing else on the page changes:
 * beside the button, or, with `announce="toast"`, a queued sync in a toast, for a button in
 * something that can close before the answer comes (a Health row's actions). Errors always stay
 * beside the button.
 */
export function SyncNow({
  slug,
  brandId,
  connectionId,
  name,
  announce = "inline",
}: {
  slug: string;
  brandId: string;
  connectionId: string;
  /** The account's name, so each button says which connection it syncs. */
  name: string;
  announce?: "inline" | "toast";
}) {
  const toast = useToast();
  const [state, action, pending] = useActionState<SyncNowState, FormData>(syncNow, {});
  const toasted = announce === "toast" && state.queued === true;
  useEffect(() => {
    if (toasted && state.message) toast(state.message);
    // Each new answer from the action, once; never a new toast function.
  }, [state]);
  const id = `sync-${connectionId}`;
  return (
    <form action={action} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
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
        {toasted ? null : state.message}
      </span>
    </form>
  );
}
