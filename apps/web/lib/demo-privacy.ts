// Anyone signed in may join the demo workspace, from any other workspace on the install, so the
// demo's members never learn who else joined: a member there sees only their own row of people,
// and "Demo member" wherever a page would name someone. The demo's owners and admins (the people
// running the install) see everyone, as in any workspace. No database here, so it's tested alone.
import type { MembershipRole } from "@backcast/db";
import { DEMO_WORKSPACE } from "@backcast/demo/workspace";

/** What a page says in place of a person's name in the demo. */
export const DEMO_MEMBER = "Demo member";

/**
 * Whether this reader must not see other people: anyone in the demo but its owners and admins, so
 * a role added later hides people until someone decides otherwise.
 */
export function hidesPeople(workspaceId: string, role: MembershipRole): boolean {
  return workspaceId === DEMO_WORKSPACE.id && role !== "owner" && role !== "admin";
}

/** A person's name as this reader may see it: "Demo member" when people are hidden. */
export function personName<T extends string | null | undefined>(
  name: T,
  hide: boolean,
): T | typeof DEMO_MEMBER {
  return hide && name ? DEMO_MEMBER : name;
}

/** The workspace's people as this reader may see them: only their own row when hidden. */
export function visibleMembers<T extends { userId: string }>(
  members: readonly T[],
  me: string,
  hide: boolean,
): T[] {
  return hide ? members.filter((m) => m.userId === me) : [...members];
}
