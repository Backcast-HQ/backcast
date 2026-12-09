import { Icon } from "@backcast/ui";
import { signOut } from "../app/(auth)/actions.ts";
import type { SignedInUser } from "../lib/session.ts";

/** Who is signed in, and the way out. A form, so signing out works without JavaScript. */
export function AccountMenu({ user }: { user: SignedInUser }) {
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-3">
      <div className="flex min-w-0 flex-col px-2.5 pb-1">
        {user.name ? <span className="truncate text-[13px] font-semibold">{user.name}</span> : null}
        <span className="truncate text-xs text-muted">{user.email}</span>
      </div>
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
