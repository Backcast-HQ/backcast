import { Button, Icon } from "@backcast/ui";
import { endOperateAsAction } from "../app/(auth)/operate-as/actions.ts";
import { memberLabel, type ActiveOperateAs } from "../lib/operate-as.ts";

/**
 * Across the top of every signed-in page in a session as a member (ADR 0030). It has no close
 * button: it's there for as long as the session is, so nobody forgets whose eyes they're using.
 * End session posts a server action that takes nothing, ending only the session this browser holds.
 */
export function OperateAsBanner({ session }: { session: ActiveOperateAs }) {
  return (
    <div
      role="region"
      aria-label="Viewing as a member"
      className="sticky top-0 z-50 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-warning-border bg-warning-bg px-4 py-2 text-sm text-warning-text"
    >
      <Icon name="alert" strokeWidth={1.75} className="shrink-0 text-warning" />
      <p className="min-w-0 flex-1">
        You&rsquo;re viewing as <strong>{memberLabel(session)}</strong> ({session.staff.name}).{" "}
        <span className="whitespace-nowrap">
          {session.write ? "Changes allowed." : "Read only."}
        </span>
      </p>
      <form action={endOperateAsAction}>
        <Button type="submit" variant="secondary" size="sm">
          End session
        </Button>
      </form>
    </div>
  );
}
