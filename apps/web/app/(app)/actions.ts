"use server";

import { addMember, markWalkthroughSeen } from "@backcast/db";
import { redirect } from "next/navigation";
import { auditLog } from "../../lib/audit.ts";
import { getDb } from "../../lib/db.ts";
import { isOperateAs } from "../../lib/operate-as.ts";
import { DEMO_WORKSPACE, demoAvailable } from "../../lib/demo.ts";
import { requireUser } from "../../lib/session.ts";
import { workspaceUrl } from "../../lib/workspace-hosts.ts";

/**
 * Joins the signed-in user to the demo workspace, as a member, and opens it: anyone signed in, on
 * an install with the demo loaded, whatever workspaces they have. A server action can be called
 * directly, so it checks the demo is there itself. Someone already in it keeps their role
 * (`addMember` adds nothing when they're a member).
 */
export async function openDemo(): Promise<void> {
  const user = await requireUser();
  // A session as a member (ADR 0030) never joins them to anything.
  // Nor does a sign-in held to one workspace (ADR 0063).
  if (user.onlyWorkspace || (await isOperateAs())) redirect("/");
  if (!(await demoAvailable())) redirect("/");
  const person = { kind: "user" as const, userId: user.id, name: user.name, email: user.email };
  const audit = await auditLog().context(DEMO_WORKSPACE, person);
  await getDb().tenant.withWorkspace(
    DEMO_WORKSPACE.id,
    (tx) => addMember(tx, DEMO_WORKSPACE.id, user.id, "member"),
    { audit },
  );
  redirect(workspaceUrl(DEMO_WORKSPACE.slug));
}

/**
 * Notes that the signed-in person has closed the first-login walkthrough, so it doesn't open by
 * itself again (issue #185). Their own row only (withUser, under the users table's self policy). A
 * session as a member (ADR 0030) never writes it: that's support staff looking, not the member.
 */
export async function walkthroughDone(): Promise<void> {
  const user = await requireUser();
  if (!user.own) return;
  await markWalkthroughSeen(getDb().tenant, user.id);
}
