"use server";

import { asError, nothing, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { NewKeyForm, RevokeKeyForm, type KeyField } from "../../../../../../lib/api-key-forms.ts";
import { makeApiKey, revokeKey as revoke } from "../../../../../../lib/api-keys.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";

export interface NewKeyState {
  /** The whole key, shown once. Lives only in this response; never stored or logged. */
  token?: string;
  /** The made key's name, to say which key the token is for. */
  made?: string;
  /** The made key's id, to mark it as new in the list. Not secret: the list shows it too. */
  keyId?: string;
  error?: string;
  field?: KeyField;
  /** What was typed and picked, kept after an error so a retry doesn't widen the key. */
  name?: string;
  scope?: string;
  visibility?: "shared" | "internal";
}

/** The form's own values, to put back after an error. */
function typedFields(form: FormData): Pick<NewKeyState, "name" | "scope" | "visibility"> {
  const name = form.get("name");
  const scope = form.get("scope");
  const visibility = form.get("visibility");
  return {
    ...(typeof name === "string" ? { name } : {}),
    ...(typeof scope === "string" ? { scope } : {}),
    ...(visibility === "shared" || visibility === "internal" ? { visibility } : {}),
  };
}

/**
 * Makes an API key. A server action can be called directly, so the role is checked here on every
 * call, not only by hiding the form.
 */
export const createKey = workspaceAction(
  asError,
  async function createKey(_prev: NewKeyState, form: FormData): Promise<NewKeyState> {
    const parsed = NewKeyForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      if (field === "slug" || field === undefined) notFound();
      return {
        error: issue?.message ?? "Check the form.",
        field: field as KeyField,
        ...typedFields(form),
      };
    }
    const { slug, ...input } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const result = await inWorkspace(
      ctx,
      (tx, role) =>
        makeApiKey(tx, { workspaceId: ctx.workspace.id, userId: ctx.user.id, role }, input),
      { hold: true },
    );
    if (!result.ok) {
      return {
        error: result.error,
        ...(result.field ? { field: result.field } : {}),
        ...typedFields(form),
      };
    }
    revalidatePath(`/w/${slug}/settings/api-keys`);
    return { token: result.token, made: result.name, keyId: result.keyId };
  },
);

/**
 * Revokes an API key at once. Owners and admins only, checked here on every call. A key that's
 * already revoked, or isn't this workspace's, is left as it is: the page just shows the list again.
 */
export const revokeKey = workspaceAction(
  nothing,
  async function revokeKey(form: FormData): Promise<void> {
    const parsed = RevokeKeyForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, keyId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, (tx, role) =>
      revoke(tx, { workspaceId: ctx.workspace.id, role }, keyId),
    );
    if (outcome === "forbidden") throw new Error("Only owners and admins can revoke API keys");
    revalidatePath(`/w/${slug}/settings/api-keys`);
  },
);
