import type { MembershipRole } from "@backcast/db";

/**
 * Who may rename and delete a workspace's saved templates (ADR 0019, "Saved templates"): owners and
 * admins. Any member may save one and start from one.
 */
export function canManageTemplates(role: MembershipRole): boolean {
  return role === "owner" || role === "admin";
}
