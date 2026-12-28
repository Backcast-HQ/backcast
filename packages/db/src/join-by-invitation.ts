// Joining by an invitation, once it's known to be open and theirs: by its link (system.ts), or signed
// in by the workspace's identity provider (sso-sign-in.ts). As backcast_system, with the workspace, the
// person's membership and the invitation locked, in that order (team.ts).
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { auditTx, recordAudit, type AuditContext } from "./audit.ts";
import { invitationBrands, invitations, type InvitationRole } from "./schema/invitations.ts";
import { membershipDepartures } from "./schema/sso.ts";
import { membershipBrands, memberships } from "./schema/tenancy.ts";

type Tx = Parameters<Parameters<NodePgDatabase["transaction"]>[0]>[0];

/** Joins with the invitation's role and brands, unless they're in already, and marks it accepted. */
export async function joinByInvitation(
  tx: Tx,
  invitation: {
    workspaceId: string;
    id: string;
    email: string;
    role: InvitationRole;
    allBrands: boolean;
  },
  userId: string,
  now: Date,
  audit: AuditContext | null,
): Promise<void> {
  const { workspaceId, id, email, role, allBrands } = invitation;
  const [joined] = await tx
    .insert(memberships)
    .values({ workspaceId, userId, role, allBrands })
    .onConflictDoNothing()
    .returning({ id: memberships.userId });
  if (joined && !allBrands) {
    const scope = await tx
      .select({ brandId: invitationBrands.brandId })
      .from(invitationBrands)
      .where(eq(invitationBrands.invitationId, id));
    if (scope.length > 0) {
      await tx
        .insert(membershipBrands)
        .values(scope.map(({ brandId }) => ({ workspaceId, userId, brandId })));
    }
  }
  // Back by invitation: their having left before no longer counts (ADR 0064).
  await tx
    .delete(membershipDepartures)
    .where(
      and(eq(membershipDepartures.workspaceId, workspaceId), eq(membershipDepartures.email, email)),
    );
  if (joined && audit && audit.workspaceId === workspaceId) {
    auditTx(tx, audit);
    await recordAudit(tx, "member.joined", { type: "member", id: joined.id, label: email });
  }
  await tx
    .update(invitations)
    .set({ acceptedAt: now, acceptedBy: userId })
    .where(and(eq(invitations.workspaceId, workspaceId), eq(invitations.id, id)));
}
