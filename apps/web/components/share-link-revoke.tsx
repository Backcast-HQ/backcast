"use client";

import { Button } from "@backcast/ui";
import { useEffect } from "react";
import { revokeShareLinkAction } from "../app/(app)/w/[slug]/b/[brandId]/sharing/actions.ts";
import type { ActionResult } from "../lib/action-result.ts";
import { useFormAction } from "../lib/use-action.ts";

/**
 * Revoke…, then Revoke link. Rendered for every card, live or not: once the link stops, the buttons
 * go and the card moves below the live ones, and focus goes to its name where it lands.
 */
export function RevokeShareLink({
  slug,
  brandId,
  linkId,
  label,
  live,
  headingId,
}: {
  slug: string;
  brandId: string;
  linkId: string;
  label: string;
  live: boolean;
  /** The card's heading, which takes focus after a revoke. */
  headingId: string;
}) {
  const { state, pending, form } = useFormAction<ActionResult>(revokeShareLinkAction, {
    errors: "toast",
    repeatable: true,
  });
  useEffect(() => {
    if (!state.done) return;
    const heading = document.getElementById(headingId);
    heading?.focus();
    // FocusKeeper may have put focus there already, and focusing it again doesn't scroll.
    heading?.scrollIntoView({ block: "nearest" });
  }, [state, headingId]);
  const describedBy = `${linkId}-revoke`;
  if (!live) return null;
  return (
    <details className="group">
      <summary className="-ml-3 inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">Revoke…</span>
        <span className="hidden group-open:inline">Keep it</span>
      </summary>
      <form {...form} className="mt-3 flex flex-col items-start gap-3">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="brandId" value={brandId} />
        <input type="hidden" name="linkId" value={linkId} />
        <p id={describedBy} className="text-sm text-text-2">
          Revoke “{label}”? Anyone opening it sees that it doesn&apos;t work, from now on. This
          can&apos;t be undone.
        </p>
        <Button
          type="submit"
          variant="danger"
          size="sm"
          pending={pending}
          aria-describedby={describedBy}
        >
          {pending ? "Revoking…" : "Revoke link"}
        </Button>
        {state.error ? <noscript>{state.error}</noscript> : null}
      </form>
    </details>
  );
}
