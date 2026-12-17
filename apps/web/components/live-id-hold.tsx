"use client";

import { Button } from "@backcast/ui";
import { useActionState } from "react";
import {
  acceptLiveIdDeletions,
  type AcceptDeletionsState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts";

/**
 * A held weekly check of a stream's records (ADR 0041): what it found, that nothing was removed,
 * and for an owner or admin within its week, a button to accept the deletions. The reason is the
 * check's own words, with its counts, and is shown as text only.
 */
export function LiveIdHold({
  slug,
  brandId,
  connectionId,
  listingId,
  name,
  stream,
  reason,
  released,
  stale,
  editable,
}: {
  slug: string;
  brandId: string;
  connectionId: string;
  listingId: string;
  /** The connection's name, so the button says which connection it's for. */
  name: string;
  stream: string;
  reason: string;
  released: boolean;
  stale: boolean;
  editable: boolean;
}) {
  const [state, action, pending] = useActionState<AcceptDeletionsState, FormData>(
    acceptLiveIdDeletions,
    {},
  );
  const id = `live-ids-${listingId}`;
  const accepted = released || state.accepted === true;
  return (
    <div className="mt-2 rounded-md border border-border bg-sunken p-2 text-xs text-text-2">
      <p>
        The weekly check of {stream} was held: {reason}. Nothing was removed.
      </p>
      {accepted ? (
        <p className="mt-1">Accepted. They&apos;re removed on the connection&apos;s next sync.</p>
      ) : stale ? (
        <p className="mt-1">This check is over a week old. The next weekly check will be used.</p>
      ) : editable ? (
        <form action={action} className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="connectionId" value={connectionId} />
          <input type="hidden" name="listingId" value={listingId} />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            disabled={pending}
            aria-label={`Accept these deletions: ${name}, ${stream}`}
            aria-describedby={id}
          >
            {pending ? "Accepting…" : "Accept these deletions"}
          </Button>
          <span id={id} role="status">
            {state.message}
          </span>
        </form>
      ) : null}
    </div>
  );
}
