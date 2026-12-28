"use server";

import { deleteConversation } from "@backcast/db";
import { notFound } from "next/navigation";
import { getDb } from "../../../../../../../lib/db.ts";
import { asError, workspaceAction } from "../../../../../../../lib/workspace-action.ts";
import { requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { type ActionResult } from "../../../../../../../lib/action-result.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Deletes one of the person's own conversations, for good (ADR 0024). RLS lets nobody else's go:
 * not an owner's, not by id. Says why when it didn't, so the page never claims a deletion. A
 * read-only workspace allows it, as it allows leaving.
 */
export const deleteConversationAction = workspaceAction(
  asError,
  async function deleteConversationAction(form: FormData): Promise<ActionResult> {
    const slug = form.get("slug");
    const brandId = form.get("brandId");
    const id = form.get("conversationId");
    if (typeof slug !== "string" || !slug) notFound();
    if (typeof brandId !== "string" || !UUID.test(brandId)) notFound();
    if (typeof id !== "string" || !UUID.test(id)) notFound();
    const ctx = await requireWorkspace(slug);
    const gone = await getDb().tenant.withWorkspaceUser(ctx.workspace.id, ctx.user.id, (tx) =>
      deleteConversation(tx, ctx.workspace.id, ctx.user.id, id),
    );
    if (!gone) return { error: "That conversation is already gone." };
    return { done: "Conversation deleted." };
  },
  { allowReadOnly: () => true },
);
