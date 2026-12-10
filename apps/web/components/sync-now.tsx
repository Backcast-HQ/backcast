"use client";

import { Button, Icon, useToast } from "@backcast/ui";
import { useActionState } from "react";
import {
  syncNow,
  type SyncNowState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts";

/**
 * Queues the connection's sync. The answer is announced, since nothing else on the page changes:
 * beside the button, or in a toast where the button sits in something that can close before the
 * answer comes (a Health row's actions).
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
  const [state, action, pending] = useActionState<SyncNowState, FormData>(async (prev, form) => {
    const next = await syncNow(prev, form);
    if (announce === "toast" && next.message) toast(next.message);
    return next;
  }, {});
  const id = `sync-${connectionId}`;
  const inline = announce === "inline";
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
        aria-describedby={inline ? id : undefined}
      >
        <Icon name="sync" size={14} />
        {pending ? "Queuing…" : "Sync now"}
      </Button>
      {inline ? (
        <span id={id} role="status" className="text-xs text-text-2">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
