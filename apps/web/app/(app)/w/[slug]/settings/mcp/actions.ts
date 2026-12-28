"use server";

import { asError, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { McpForm, McpOnForm, type KeyField } from "../../../../../../lib/api-key-forms.ts";
import {
  regenerateMcpKeyFor,
  turnOffMcpFor,
  turnOnMcpFor,
  type McpKeyResult,
} from "../../../../../../lib/api-keys.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { type ActionResult } from "../../../../../../lib/action-result.ts";

export interface McpKeyState extends ActionResult {
  /** The whole MCP key, shown once. Lives only in this response; never stored or logged. */
  token?: string;
  keyId?: string;
  field?: KeyField;
  /** What was picked, kept after an error so a retry doesn't widen the key. */
  scope?: string;
  visibility?: "shared" | "internal";
  draft?: boolean;
}

function answer(slug: string, result: McpKeyResult, picked: Partial<McpKeyState> = {}) {
  if (!result.ok) {
    return { error: result.error, ...(result.field ? { field: result.field } : {}), ...picked };
  }
  revalidatePath(`/w/${slug}/settings/mcp`);
  revalidatePath(`/w/${slug}/settings/api-keys`);
  return { token: result.token, keyId: result.keyId };
}

/**
 * Turns MCP on and makes its key, scoped as picked. A server action can be called directly, so the
 * role is checked on every call, not only by hiding the button.
 */
export const turnOnMcpAction = workspaceAction(
  asError,
  async function turnOnMcpAction(_prev: McpKeyState, form: FormData): Promise<McpKeyState> {
    const scope = form.get("scope");
    const visibility = form.get("visibility");
    const picked: Pick<McpKeyState, "scope" | "visibility" | "draft"> = {
      ...(typeof scope === "string" ? { scope } : {}),
      ...(form.get("draft") === "on" ? { draft: true } : {}),
      ...(visibility === "shared" || visibility === "internal"
        ? { visibility: visibility as "shared" | "internal" }
        : {}),
    };
    const parsed = McpOnForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      if (field === "slug" || field === undefined) notFound();
      return { error: issue?.message ?? "Check the form.", field: field as KeyField, ...picked };
    }
    const { slug, ...input } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const result = await inWorkspace(
      ctx,
      (tx, role) =>
        turnOnMcpFor(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id, role }, input),
      { hold: true },
    );
    return answer(slug, result, picked);
  },
);

/** Revokes the MCP key and makes a new one that reads the same. Owners and admins only. */
export const regenerateMcpKeyAction = workspaceAction(
  asError,
  async function regenerateMcpKeyAction(_prev: McpKeyState, form: FormData): Promise<McpKeyState> {
    const parsed = McpForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const result = await inWorkspace(
      ctx,
      (tx, role) =>
        regenerateMcpKeyFor(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id, role }),
      { hold: true },
    );
    return answer(slug, result);
  },
);

/** Turns MCP off and revokes its key at once. Owners and admins only. */
export const turnOffMcpAction = workspaceAction(
  asError,
  async function turnOffMcpAction(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = McpForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, (tx, role) =>
      turnOffMcpFor(tx, { workspaceId: ctx.workspace.id, role }),
    );
    if (outcome === "forbidden") return { error: "Only owners and admins can turn MCP off." };
    revalidatePath(`/w/${slug}/settings/mcp`);
    revalidatePath(`/w/${slug}/settings/api-keys`);
    return { done: "MCP turned off." };
  },
);
