import type { MembershipRole } from "@backcast/db";

/**
 * Who may rename and delete a workspace's saved templates (ADR 0019, "Saved templates"): owners and
 * admins. Any member may save one and start from one.
 */
export function canManageTemplates(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}

/**
 * Who may detach a report from its host template (ADR 0019, "Amendment: host templates"): owners
 * and admins, as it's one way and lifts a lock the team's agency may rely on.
 */
export function canDetachReports(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}
