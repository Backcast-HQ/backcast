"use client";

import { Alert, Button } from "@backcast/ui";
import { setEngagementStatus } from "../app/(app)/w/[slug]/b/[brandId]/engagements/actions.ts";
import type { GoalFormState } from "../lib/goal-change.ts";
import { useFormAction } from "../lib/use-action.ts";

/** Archives an engagement, or restores an archived one. Its efforts stay in it. */
export function EngagementStatusButton({
  slug,
  brandId,
  engagementId,
  archived,
}: {
  slug: string;
  brandId: string;
  engagementId: string;
  archived: boolean;
}) {
  const { state, pending, form } = useFormAction<GoalFormState>(setEngagementStatus);
  return (
    <form {...form} className="flex flex-col gap-2">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="engagementId" value={engagementId} />
      <input type="hidden" name="status" value={archived ? "active" : "archived"} />
      <Button type="submit" variant="secondary" pending={pending} className="w-fit">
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
