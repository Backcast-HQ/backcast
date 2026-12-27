import type { MembershipRole } from "@backcast/db";

const ownerOrAdmin = (role: MembershipRole) => role === "owner" || role === "admin";

/**
 * Who may save, rename and delete a workspace's saved templates (ADR 0019, "Saved templates"):
 * owners and admins, as everyone in the workspace starts from them. Any member may start from one.
 */
export function canManageTemplates(role: MembershipRole): boolean {
  return ownerOrAdmin(role);
}

/**
 * Who may detach a report from its host template (ADR 0019, "Amendment: host templates"): owners
 * and admins, as it's one way and lifts a lock the team's agency may rely on.
 */
export function canDetachReports(role: MembershipRole): boolean {
  return ownerOrAdmin(role);
}

/**
 * Who may publish a report (ADR 0019, "Amended at build: roles"): owners and admins, since a
 * publish is what share links, the API, MCP and plugins show. Members make and edit drafts.
 */
export function canPublishReports(role: MembershipRole): boolean {
  return ownerOrAdmin(role);
}

/** Whether the role deletes any report (but the Dashboard), not only its own unpublished ones. */
export function canDeleteAnyReport(role: MembershipRole): boolean {
  return ownerOrAdmin(role);
}

/**
 * Who may delete a report: an owner or admin any (but the Dashboard, which goes only with its
 * brand); a member only one they made that was never published, so nothing a reader sees goes.
 */
export function canDeleteReport(
  role: MembershipRole,
  userId: string,
  report: { createdBy: string | null; publishedVersion: number | null; dashboard: boolean },
): boolean {
  if (report.dashboard) return false;
  if (canDeleteAnyReport(role)) return true;
  return report.createdBy === userId && report.publishedVersion === null;
}
