"use client";

import { Alert, Button, Icon } from "@backcast/ui";
import { useActionState } from "react";
import type { PurchaseActionsState } from "../app/(app)/w/[slug]/b/[brandId]/conversions/actions.ts";

type Action = (prev: PurchaseActionsState, form: FormData) => Promise<PurchaseActionsState>;

export const PURCHASE_FORM_ID = "purchase-actions";
export const LEAD_FORM_ID = "lead-actions";

const WORDS = {
  purchase: {
    id: PURCHASE_FORM_ID,
    save: "Save purchase actions",
    saved: "Saved. Attributed orders and revenue now count the ticked actions.",
    cleared: "Cleared. Attributed orders and revenue have no source until you choose again.",
  },
  lead: {
    id: LEAD_FORM_ID,
    save: "Save lead actions",
    saved: "Saved. Ad leads now count the ticked Google Ads actions.",
    cleared: "Cleared. Ad leads count no Google Ads actions until you choose again.",
  },
} as const;

/**
 * Saves the purchase (or Google lead) actions ticked in the tables above it. The checkboxes and
 * the list of actions shown join this form through their `form` attribute, so each stays in its
 * own row.
 */
export function PurchaseActionsForm({
  action,
  chosen,
  kind = "purchase",
}: {
  action: Action;
  chosen: boolean;
  kind?: keyof typeof WORDS;
}) {
  const [state, formAction, pending] = useActionState<PurchaseActionsState, FormData>(action, {});
  const words = WORDS[kind];
  return (
    <form id={words.id} action={formAction} className="flex flex-col gap-3">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : state.saved ? (
        <p role="status" className="flex items-center gap-1.5 text-sm text-success">
          <Icon name="check" size={16} strokeWidth={2.5} />
          {state.saved === "cleared" ? words.cleared : words.saved}
        </p>
      ) : null}
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Button type="submit" name="intent" value="save" disabled={pending}>
          {pending ? "Saving…" : words.save}
        </Button>
        {chosen ? (
          <Button type="submit" name="intent" value="clear" variant="ghost" disabled={pending}>
            Clear the choice
          </Button>
        ) : null}
      </div>
    </form>
  );
}
