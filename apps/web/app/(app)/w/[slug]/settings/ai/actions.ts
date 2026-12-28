"use server";

import {
  getAiSettings,
  openAiKey,
  removeAiSettings,
  saveAiSettings,
  type AiSettings,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import {
  AiSettingsForm,
  canManageAi,
  normalBaseUrl,
  type AiField,
} from "../../../../../../lib/ai-forms.ts";
import {
  baseUrlProblem,
  KEY_AGAIN,
  keyModeFor,
  runConnectionTest,
  type TestState,
} from "../../../../../../lib/ai-settings.ts";
import { getVault } from "../../../../../../lib/db.ts";
import { asError, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";
import { type ActionResult } from "../../../../../../lib/action-result.ts";

export interface SaveState extends ActionResult {
  field?: AiField;
}

type Parsed = { ok: true; form: AiSettingsForm } | { ok: false; state: SaveState };

function parse(form: FormData): Parsed {
  const parsed = AiSettingsForm.safeParse(Object.fromEntries(form));
  if (parsed.success) {
    // A base URL this server may not reach is refused before anything is saved or sent.
    const problem = baseUrlProblem(parsed.data);
    return problem ? { ok: false, state: problem } : { ok: true, form: parsed.data };
  }
  const issue = parsed.error.issues[0];
  const field = issue?.path[0];
  if (field === "slug" || field === undefined) notFound();
  return {
    ok: false,
    state: { error: issue?.message ?? "Check the form.", field: field as AiField },
  };
}

/**
 * Saves the workspace's AI settings. A server action can be called directly, so the role is
 * checked here on every call. A new key is sealed at once and never sent back; a blank key keeps
 * the saved one only while the provider and base URL stay the same.
 */
export const saveAi = workspaceAction(
  asError,
  async function saveAi(_prev: SaveState, form: FormData): Promise<SaveState> {
    const parsed = parse(form);
    if (!parsed.ok) return parsed.state;
    const { slug, provider, model, baseUrl, key, monthlyTokenLimit } = parsed.form;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageAi(role)) return "forbidden" as const;
      const next = { provider, baseUrl: normalBaseUrl(baseUrl) };
      const saved = await getAiSettings(tx, ctx.workspace.id);
      return saveAiSettings(tx, getVault(), ctx.workspace.id, {
        ...next,
        model,
        key: keyModeFor(saved, next, key),
        monthlyTokenLimit: monthlyTokenLimit ?? null,
        updatedBy: ctx.user.id,
      });
    });
    if (outcome === "forbidden") return { error: "Only owners and admins can change AI settings." };
    if (!outcome.ok) {
      return outcome.reason === "key_needed"
        ? { error: KEY_AGAIN, field: "key" }
        : { error: "Enter the API key.", field: "key" };
    }
    revalidatePath(`/w/${slug}/settings/ai`);
    return { done: "AI settings saved." };
  },
);

/**
 * Tests the form's values against the provider without saving them. Owners and admins only, like
 * saving: the test can use the saved key, and reaches the base URL from the server.
 */
export const testAi = workspaceAction(
  asError,
  async function testAi(_prev: TestState, form: FormData): Promise<TestState> {
    const parsed = parse(form);
    if (!parsed.ok) return parsed.state;
    const ctx = await requireWorkspace(parsed.form.slug);
    const saved = await inWorkspace(ctx, async (tx, role) =>
      canManageAi(role) ? getAiSettings(tx, ctx.workspace.id) : ("forbidden" as const),
    );
    if (saved === "forbidden") return { error: "Only owners and admins can test AI settings." };
    return runConnectionTest(parsed.form, saved as AiSettings | null, {
      openSavedKey: (expected) =>
        inWorkspace(ctx, (tx, role) =>
          canManageAi(role)
            ? openAiKey(tx, getVault(), ctx.workspace.id, expected)
            : Promise.resolve(null),
        ),
    });
  },
);

/**
 * Turns the assistant off: removes the settings and the saved key. Owners and admins only. Says
 * why when it didn't, so the page never claims a removal that a refusal stopped.
 */
export const removeAi = workspaceAction(
  asError,
  async function removeAi(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const slug = form.get("slug");
    if (typeof slug !== "string" || !slug) notFound();
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) =>
      canManageAi(role) ? removeAiSettings(tx, ctx.workspace.id) : ("forbidden" as const),
    );
    if (outcome === "forbidden") return { error: "Only owners and admins can remove AI settings." };
    revalidatePath(`/w/${slug}/settings/ai`);
    return { done: "AI settings removed." };
  },
);
