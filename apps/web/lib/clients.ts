// What the app opens to a client (ADR 0060): someone the team reports to, who reads their brands'
// published work and changes nothing. They're refused everywhere by default (withMember,
// inWorkspace, workspaceAction); the pages that let them in are held to a list by
// test/client-role.test.ts. No database here, so it's safe in the browser.
import type { MembershipRole } from "@backcast/db";

export const isClient = (role: MembershipRole): boolean => role === "client";

/** What an action answers a client, who can change nothing but their own account and leaving. */
export const CLIENT_REFUSAL = "You can read this workspace's reports, but not change anything.";

/**
 * Which targets and notes a member's page reads (ADR 0011, 0053): shared ones unless they ask for
 * the internal ones too, and only ever shared ones for a client, whatever the URL asks for.
 */
export function pageReader(role: MembershipRole, internal: boolean): "internal" | "shared" {
  return internal && !isClient(role) ? "internal" : "shared";
}
