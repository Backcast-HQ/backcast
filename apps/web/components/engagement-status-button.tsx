"use client";

import { Alert, Button } from "@backcast/ui";
import { useActionState } from "react";
import { setEngagementStatus } from "../app/(app)/w/[slug]/c/[clientId]/engagements/actions.ts";
import type { GoalFormState } from "../lib/goal-change.ts";

/** Archives an engagement, or restores an archived one. Its efforts stay in it. */
export function EngagementStatusButton({
  slug,
  clientId,
  engagementId,
  archived,
}: {
  slug: string;
  clientId: string;
  engagementId: string;
  archived: boolean;
}) {
  const [state, action, pending] = useActionState<GoalFormState, FormData>(setEngagementStatus, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="engagementId" value={engagementId} />
      <input type="hidden" name="status" value={archived ? "active" : "archived"} />
      <Button type="submit" variant="secondary" disabled={pending} className="w-fit">
        {archived ? "Restore engagement" : "Archive engagement"}
      </Button>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}
