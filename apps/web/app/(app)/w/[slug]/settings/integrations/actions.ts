"use server";

import { asError, nothing, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import {
  addPlatformApp,
  removePlatformApp,
  setConnectorHidden,
  updatePlatformApp,
} from "@backcast/db";
import { revalidatePath } from "next/cache";
import { notFound } from "next/navigation";
import { getVault } from "../../../../../../lib/db.ts";
import {
  APP_KINDS,
  canManageApps,
  ConnectorVisibilityForm,
  EditAppForm,
  NewAppForm,
  RemoveAppForm,
  type AppField,
} from "../../../../../../lib/platform-app-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../lib/workspace.ts";

export interface NewAppState {
  /** The added app's name, to say it worked. */
  added?: string;
  error?: string;
  field?: AppField;
  /** What was typed, kept after an error. Never the secret. */
  label?: string;
  clientId?: string;
}

/**
 * Adds a platform app. A server action can be called directly, so the role is checked here on
 * every call. The secret is sealed at once and never sent back.
 */
export const addApp = workspaceAction(
  asError,
  async function addApp(_prev: NewAppState, form: FormData): Promise<NewAppState> {
    const parsed = NewAppForm.safeParse(Object.fromEntries(form));
    const typed = () => {
      const label = form.get("label");
      const clientId = form.get("clientId");
      return {
        ...(typeof label === "string" ? { label } : {}),
        ...(typeof clientId === "string" ? { clientId } : {}),
      };
    };
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      if (field === "slug" || field === "kind" || field === undefined) notFound();
      return { error: issue?.message ?? "Check the form.", field: field as AppField, ...typed() };
    }
    const { slug, kind, label, clientId, secret } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const result = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageApps(role)) return "forbidden" as const;
      return addPlatformApp(tx, getVault(), ctx.workspace.id, {
        kind,
        label,
        clientId,
        secret,
        createdBy: ctx.user.id,
      });
    });
    if (result === "forbidden") return { error: "Only owners and admins can add apps." };
    if (!result.ok) {
      return {
        error: `This workspace already has that ${APP_KINDS[kind].noun}.`,
        field: "clientId",
        ...typed(),
      };
    }
    revalidatePath(`/w/${slug}/settings/integrations`);
    return { added: label };
  },
);

export interface EditAppState {
  /** The saved name, to say it worked. */
  saved?: string;
  error?: string;
  field?: AppField;
  /** The name typed, kept after an error. Never the secret. */
  label?: string;
}

/** Renames an app, or replaces its secret. Owners and admins only, checked here on every call. */
export const editApp = workspaceAction(
  asError,
  async function editApp(_prev: EditAppState, form: FormData): Promise<EditAppState> {
    const parsed = EditAppForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = issue?.path[0];
      if (field !== "label" && field !== "secret") notFound();
      const label = form.get("label");
      return {
        error: issue?.message ?? "Check the form.",
        field,
        ...(typeof label === "string" ? { label } : {}),
      };
    }
    const { slug, appId, label, secret } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) =>
      canManageApps(role)
        ? updatePlatformApp(tx, getVault(), appId, { label, secret })
        : ("forbidden" as const),
    );
    if (outcome === "forbidden") return { error: "Only owners and admins can change apps." };
    if (!outcome) notFound();
    revalidatePath(`/w/${slug}/settings/integrations`);
    return { saved: label };
  },
);

/** Removes an app. Owners and admins only, checked here on every call. */
export const removeApp = workspaceAction(
  nothing,
  async function removeApp(form: FormData): Promise<void> {
    const parsed = RemoveAppForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, appId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) =>
      canManageApps(role) ? removePlatformApp(tx, appId) : ("forbidden" as const),
    );
    if (outcome === "forbidden") throw new Error("Only owners and admins can remove apps");
    revalidatePath(`/w/${slug}/settings/integrations`);
  },
);

/**
 * Shows or hides a connector on the workspace's "Add a connection" screens: a plain form post, so
 * the switch works without JavaScript. Owners and admins only, checked here on every call. Its
 * connections, if any, are untouched: they keep syncing and showing.
 */
export const setConnectorVisibility = workspaceAction(
  nothing,
  async function setConnectorVisibility(form: FormData): Promise<void> {
    const parsed = ConnectorVisibilityForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, provider, shown } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageApps(role)) return "forbidden" as const;
      await setConnectorHidden(tx, ctx.workspace.id, provider, shown === "off", ctx.user.id);
      return "ok" as const;
    });
    if (outcome === "forbidden")
      throw new Error("Only owners and admins can show or hide connectors");
    revalidatePath(`/w/${slug}/settings/integrations`);
  },
);
