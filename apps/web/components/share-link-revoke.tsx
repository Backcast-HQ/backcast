"use client";

import { Button } from "@backcast/ui";
import { useActionState, useEffect } from "react";
import {
  revokeShareLinkAction,
  type RevokeShareLinkState,
} from "../app/(app)/w/[slug]/b/[brandId]/sharing/actions.ts";

/**
 * Revoke…, then Revoke link. Rendered for every card, live or not, so its status stays mounted:
 * once the link stops, the buttons go, the result is announced, and focus moves to the card's name.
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
  const [state, action, pending] = useActionState<RevokeShareLinkState, FormData>(
    revokeShareLinkAction,
    {},
  );
  useEffect(() => {
    if (state.revoked === undefined) return;
    const heading = document.getElementById(headingId);
    heading?.focus();
    // FocusKeeper may have put focus there already, and focusing it again doesn't scroll.
    heading?.scrollIntoView({ block: "nearest" });
  }, [state, headingId]);
  const said = state.error
    ? state.error
    : state.revoked === true
      ? `Revoked “${label}”. It no longer works.`
      : state.revoked === false
        ? "This link had already stopped working."
        : "";
  const describedBy = `${linkId}-revoke`;
  return (
    <>
      {live ? (
        <details className="group">
          <summary className="-ml-3 inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Revoke…</span>
            <span className="hidden group-open:inline">Keep it</span>
          </summary>
          <form action={action} className="mt-3 flex flex-col gap-3">
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="brandId" value={brandId} />
            <input type="hidden" name="linkId" value={linkId} />
            <p id={describedBy} className="text-sm text-text-2">
              Revoke “{label}”? Anyone opening it sees that it doesn&apos;t work, from now on. This
              can&apos;t be undone.
            </p>
            <div>
              <Button
                type="submit"
                variant="danger"
                size="sm"
                pending={pending}
                aria-describedby={describedBy}
              >
                {pending ? "Revoking…" : "Revoke link"}
              </Button>
            </div>
          </form>
        </details>
      ) : null}
      <span role="status" className="text-xs text-muted">
        {said}
      </span>
    </>
  );
}
