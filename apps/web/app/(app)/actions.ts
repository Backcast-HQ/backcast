"use server";

import { addMember } from "@backcast/db";
import { redirect } from "next/navigation";
import { getDb } from "../../lib/db.ts";
import { DEMO_WORKSPACE, demoAvailable } from "../../lib/demo.ts";
import { requireUser } from "../../lib/session.ts";
import { myWorkspaces } from "../../lib/workspace.ts";
import { workspaceUrl } from "../../lib/workspace-hosts.ts";

/**
 * Joins the signed-in user to the demo workspace, as a member, and opens it. Only for someone with
 * no workspace yet: a server action can be called directly, so hiding the button isn't enough.
 */
export async function openDemo(): Promise<void> {
  const user = await requireUser();
  if (!(await demoAvailable()) || (await myWorkspaces(user.id)).length > 0) redirect("/");
  await getDb().tenant.withWorkspace(DEMO_WORKSPACE.id, (tx) =>
    addMember(tx, DEMO_WORKSPACE.id, user.id, "member"),
  );
  redirect(workspaceUrl(DEMO_WORKSPACE.slug));
}
