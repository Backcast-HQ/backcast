"use client";

import { Alert, Button } from "@backcast/ui";
import { useActionState } from "react";
import {
  removeWorkspaceLoginAction,
  type RemoveLoginState,
} from "../app/(app)/w/[slug]/settings/integrations/actions.ts";

/**
 * Removes a workspace login after a second, explicit click, saying first which connections it would
 * leave with no login (ADR 0010, "Removing a login"). Those stay, with their history, and pause
 * until another login is linked. Nothing is revoked at the platform, and the words say so.
 */
export function RemoveLogin({
  slug,
  loginId,
  label,
  platform,
  leftWithout,
}: {
  slug: string;
  loginId: string;
  label: string;
  platform: string;
  /** The connections it's the only login of, each "<account> for <brand>". */
  leftWithout: readonly string[];
}) {
  const [state, action, pending] = useActionState<RemoveLoginState, FormData>(
    removeWorkspaceLoginAction,
    {},
  );
  const id = `remove-login-${loginId}`;
  return (
    <details className="group">
      <summary className="inline-flex h-10 cursor-pointer list-none items-center rounded-sm px-3 text-sm font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">
          Remove login…<span className="sr-only">: {label}</span>
        </span>
        <span className="hidden group-open:inline">Cancel</span>
      </summary>
      <form action={action} className="mt-2 flex flex-col gap-2">
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="loginId" value={loginId} />
        <div id={id} className="flex flex-col gap-2 text-sm text-text-2">
          <p>
            This deletes the login&apos;s saved credentials from Backcast, for every brand. It
            doesn&apos;t revoke its access at {platform}: do that there if it&apos;s no longer
            needed.
          </p>
          {leftWithout.length === 0 ? (
            <p>Every connection it serves has another login, so none of them stops.</p>
          ) : (
            <>
              <p>
                {leftWithout.length === 1
                  ? "This connection would be left with no login. It stays, with its data, and pauses until another login is linked:"
                  : `These ${leftWithout.length} connections would be left with no login. They stay, with their data, and pause until another login is linked:`}
              </p>
              <ul aria-label="Left with no login" className="list-disc pl-5">
                {leftWithout.map((c, i) => (
                  <li key={i} className="break-words">
                    {c}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        {state.error ? (
          <Alert tone="danger" role="alert">
            {state.error}
          </Alert>
        ) : null}
        <div>
          <Button type="submit" variant="danger" disabled={pending} aria-describedby={id}>
            {pending ? "Removing…" : "Remove login"}
          </Button>
        </div>
      </form>
    </details>
  );
}
