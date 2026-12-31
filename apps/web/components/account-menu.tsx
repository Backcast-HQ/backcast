import { Icon } from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "../app/(auth)/actions.ts";
import type { SignedInUser } from "../lib/session.ts";
import { sharedUrl } from "../lib/workspace-hosts.ts";
import { WalkthroughButton } from "./walkthrough.tsx";

/**
 * Who is signed in, their account (never for staff looking on as them), the way back into the
 * walkthrough and to send feedback (in a workspace), and the way out. Signing
 * out is a form, so it works without JavaScript.
 */
export function AccountMenu({ user, feedback }: { user: SignedInUser; feedback?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-3">
      <div className="flex min-w-0 flex-col px-2.5 pb-1">
        {user.name ? <span className="truncate text-[13px] font-semibold">{user.name}</span> : null}
        <span className="truncate text-xs text-muted">{user.email}</span>
      </div>
      {user.own ? (
        <Link
          href={sharedUrl("/account")}
          className="flex h-10 items-center gap-2.5 rounded-sm px-2.5 text-sm text-text-2 hover:bg-ghost-hover"
        >
          <Icon name="person" />
          Your account
        </Link>
      ) : null}
      <WalkthroughButton />
      {feedback}
      <form action={signOut}>
        <button
          type="submit"
          className="flex h-10 w-full items-center gap-2.5 rounded-sm px-2.5 text-sm text-text-2 hover:bg-ghost-hover"
        >
          <Icon name="signOut" />
          Sign out
        </button>
      </form>
    </div>
  );
}
