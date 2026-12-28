"use server";

import { asError, workspaceAction } from "../../../../../../lib/workspace-action.ts";
import {
  addPlatformApp,
  getBrand,
  getLogin,
  listPlatformApps,
  removeLogin,
  removePlatformApp,
  setConnectorHidden,
  updatePlatformApp,
} from "@backcast/db";
import { refresh, revalidatePath } from "next/cache";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import {
  addLogin,
  connectAccounts,
  failureMessage,
  readCredentials,
  type ConnectOutcome,
} from "../../../../../../lib/connect.ts";
import { connectDeps, ForbiddenError, logFailure } from "../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../lib/connectors.ts";
import { getVault } from "../../../../../../lib/db.ts";
import { appsRows } from "../../../../../../lib/app-rows.ts";
import { parseMapping } from "../../../../../../lib/login-mapping.ts";
import { PASTED_SHOPIFY_APP } from "../../../../../../lib/shopify-webhooks.ts";
import { workspacePath } from "../../../../../../lib/workspace-hosts.ts";
import type { ConnectFormState } from "../../b/[brandId]/connections/new/actions.ts";
import {
  APP_KINDS,
  canManageApps,
  ConnectorVisibilityForm,
  EditAppForm,
  NewAppForm,
  RemoveAppForm,
  sealedSecret,
  type AppField,
} from "../../../../../../lib/platform-app-forms.ts";
import {
  inWorkspace,
  requireWorkspace,
  type WorkspaceContext,
} from "../../../../../../lib/workspace.ts";
import { quoted, type ActionResult } from "../../../../../../lib/action-result.ts";

export interface NewAppState extends ActionResult {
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
    const { slug, kind, label, clientId, secret, developerToken } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const result = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageApps(role)) return "forbidden" as const;
      return addPlatformApp(tx, getVault(), ctx.workspace.id, {
        kind,
        label,
        clientId,
        secret: sealedSecret({ kind, secret, developerToken }),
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
    return { done: `Added ${quoted(label)}.` };
  },
);

export interface EditAppState extends ActionResult {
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
      if (field !== "label" && field !== "secret" && field !== "developerToken") notFound();
      const label = form.get("label");
      return {
        error: issue?.message ?? "Check the form.",
        field,
        ...(typeof label === "string" ? { label } : {}),
      };
    }
    const { slug, appId, label, secret, developerToken } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageApps(role)) return "forbidden" as const;
      const kind = (await listPlatformApps(tx)).find((a) => a.id === appId)?.kind;
      if (kind === undefined) return false;
      const token = APP_KINDS[kind].token;
      // Microsoft's client secret and developer token are sealed as one: both, or neither.
      if (token && (secret === undefined) !== (developerToken === undefined)) {
        return secret === undefined ? ("secret" as const) : ("developerToken" as const);
      }
      return updatePlatformApp(tx, getVault(), appId, {
        label,
        secret:
          secret === undefined
            ? undefined
            : sealedSecret({ kind, secret, developerToken: developerToken ?? "" }),
      });
    });
    if (outcome === "forbidden") return { error: "Only owners and admins can change apps." };
    if (outcome === "secret" || outcome === "developerToken") {
      return {
        error: "Enter a new client secret and developer token together, or leave both blank.",
        field: outcome,
        label,
      };
    }
    if (!outcome) notFound();
    revalidatePath(`/w/${slug}/settings/integrations`);
    return { done: `Saved ${quoted(label)}.` };
  },
);

/** Removes an app. Owners and admins only, checked here on every call. */
export const removeApp = workspaceAction(
  asError,
  async function removeApp(_prev: ActionResult, form: FormData): Promise<ActionResult> {
    const parsed = RemoveAppForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, appId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageApps(role)) return "forbidden" as const;
      const label = (await listPlatformApps(tx)).find((a) => a.id === appId)?.label;
      await removePlatformApp(tx, appId);
      return { label };
    });
    if (outcome === "forbidden") return { error: "Only owners and admins can remove apps." };
    revalidatePath(`/w/${slug}/settings/integrations`);
    return {
      done:
        outcome.label === undefined
          ? "That app was already removed."
          : `Removed ${quoted(outcome.label)}.`,
    };
  },
);

/**
 * Shows or hides a connector on the workspace's "Add a connection" screens: a plain form post, so
 * the switch works without JavaScript. Owners and admins only, checked here on every call. Its
 * connections, if any, are untouched: they keep syncing and showing.
 */
export const setConnectorVisibility = workspaceAction(
  asError,
  async function setConnectorVisibility(
    _prev: ActionResult,
    form: FormData,
  ): Promise<ActionResult> {
    const parsed = ConnectorVisibilityForm.safeParse(Object.fromEntries(form));
    if (!parsed.success) notFound();
    const { slug, provider, shown } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const outcome = await inWorkspace(ctx, async (tx, role) => {
      if (!canManageApps(role)) return "forbidden" as const;
      await setConnectorHidden(tx, ctx.workspace.id, provider, shown === "off", ctx.user.id);
      return "ok" as const;
    });
    if (outcome === "forbidden") {
      return { error: "Only owners and admins can show or hide connectors." };
    }
    revalidatePath(`/w/${slug}/settings/integrations`);
    const name = providerSetup(provider)?.name ?? provider;
    return {
      done:
        shown === "off"
          ? `${name} hidden from Add a connection.`
          : `${name} shown in Add a connection again.`,
    };
  },
);

const CONNECT_FORBIDDEN = "Only owners and admins can add logins and connections.";

/**
 * The workspace, if the person may add logins and connections in it (owners and admins), or null.
 * Checked again in every write's own transaction (`connectDeps`).
 */
async function managingConnections(slug: string): Promise<WorkspaceContext | null> {
  const ctx = await requireWorkspace(slug);
  return (await inWorkspace(ctx, async (_tx, role) => canManageConnections(role))) ? ctx : null;
}

const loginTarget = z.object({ slug: z.string().min(1), provider: z.string().min(1) });

/**
 * Adds a workspace login from Integrations, with no brand (ADR 0010, as EJ asked on 2026-12-16):
 * the pasted credentials are proven against the platform and sealed, exactly as a brand's
 * Add a connection does, then the person maps the accounts it reaches to brands. Nothing is
 * connected here. On a failure the form comes back with a message and only its non-secret fields.
 */
export const addWorkspaceLoginAction = workspaceAction(
  asError,
  async function addWorkspaceLoginAction(
    _prev: ConnectFormState,
    form: FormData,
  ): Promise<ConnectFormState> {
    const parsed = loginTarget.safeParse(Object.fromEntries(form));
    const setup = parsed.success ? providerSetup(parsed.data.provider) : undefined;
    // A spreadsheet or file is named per brand, by its link: no login to map from here.
    if (!parsed.success || !setup || setup.source) {
      return { error: "That platform can't be connected here." };
    }
    const { slug } = parsed.data;
    const values = Object.fromEntries(
      setup.fields
        .filter((f) => !f.secret)
        .map((f) => [f.name, String(form.get(f.name) ?? "").trim()]),
    );
    const ctx = await managingConnections(slug);
    if (!ctx) return { error: CONNECT_FORBIDDEN };
    let loginId: string;
    try {
      const pasted = readCredentials(setup, Object.fromEntries(form));
      loginId = await addLogin(
        connectDeps(ctx),
        setup,
        pasted,
        // As on a brand's form: a pasted Shopify token is the store's own app's (lib/connect.ts).
        setup.id === "shopify" && pasted.clientId === undefined
          ? { grantedTo: PASTED_SHOPIFY_APP }
          : {},
      );
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: CONNECT_FORBIDDEN };
      logFailure("add login", setup.id, error);
      return { error: failureMessage(error, setup.name), values };
    }
    redirect(workspacePath(slug, `/settings/integrations/logins/${loginId}`));
  },
);

export interface RemoveLoginState {
  error?: string;
}

/**
 * Removes a workspace login from Integrations (ADR 0010, "Removing a login"), after the person saw
 * which connections it would leave with no login and confirmed. Those stay, with their history,
 * and pause until another login is linked. Nothing is revoked at the platform. Owners and admins
 * only, checked here on every call.
 */
export const removeWorkspaceLoginAction = workspaceAction(
  asError,
  async function removeWorkspaceLoginAction(
    _prev: RemoveLoginState,
    form: FormData,
  ): Promise<RemoveLoginState> {
    const parsed = mapTarget.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That login wasn't found." };
    const { slug, loginId } = parsed.data;
    const ctx = await requireWorkspace(slug);
    const removed = await inWorkspace(ctx, async (tx, role) =>
      canManageConnections(role) ? removeLogin(tx, loginId) : ("forbidden" as const),
    );
    if (removed === "forbidden") return { error: "Only owners and admins can remove logins." };
    if (!removed) return { error: "That login wasn't found. It may have been removed already." };
    revalidatePath(`/w/${slug}/settings/integrations`);
    const row = appsRows().find((r) => r.connectors.some((c) => c.provider === removed.provider));
    redirect(workspacePath(slug, `/settings/integrations${row ? `#${row.id}` : ""}`));
  },
);

export interface MapFormState {
  error?: string;
  /** How each account went. Names are shown as text. */
  results?: { accountId: string; name: string; brand: string; ok: boolean; message?: string }[];
}

const mapTarget = z.object({ slug: z.string().min(1), loginId: z.uuid() });

/**
 * Maps a workspace login's accounts to brands: for each brand chosen, its accounts are connected
 * with the login as a brand's own picker would (`connectAccounts`), adding a connection or this
 * login to the brand's existing one. Only brands of the workspace, only for owners and admins, and
 * nothing unless the person chose a brand. Says how each account went.
 */
export const mapAccountsAction = workspaceAction(
  asError,
  async function mapAccountsAction(_prev: MapFormState, form: FormData): Promise<MapFormState> {
    const parsed = mapTarget.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { error: "That login can't be mapped." };
    const { slug, loginId } = parsed.data;
    const mapping = parseMapping(form);
    if (!mapping.ok) return { error: mapping.error };
    const ctx = await managingConnections(slug);
    if (!ctx) return { error: CONNECT_FORBIDDEN };
    const deps = connectDeps(ctx);
    const results: NonNullable<MapFormState["results"]> = [];
    try {
      const found = await deps.write(async (tx) => {
        const login = await getLogin(tx, loginId);
        const brands = new Map<string, string>();
        // One query at a time: they share the transaction's connection.
        for (const id of mapping.byBrand.keys()) {
          const brand = await getBrand(tx, id);
          if (brand) brands.set(id, brand.name);
        }
        return { login, brands };
      });
      const setup = found.login ? providerSetup(found.login.provider) : undefined;
      if (!setup || setup.source) return { error: "That login wasn't found." };
      // A brand archived since the page loaded, or one from elsewhere: nothing is mapped.
      if (found.brands.size !== mapping.byBrand.size) {
        return { error: "One of those brands wasn't found. Reload the page and try again." };
      }
      for (const [brandId, ids] of mapping.byBrand) {
        const brand = found.brands.get(brandId) ?? "";
        let outcomes: ConnectOutcome[];
        try {
          outcomes = await connectAccounts(deps, setup, brandId, loginId, ids);
        } catch (error) {
          if (error instanceof ForbiddenError) throw error;
          unstable_rethrow(error);
          logFailure("map accounts", setup.id, error);
          outcomes = ids.map((id) => ({ accountId: id, name: id, error }));
        }
        for (const o of outcomes) {
          if ("error" in o) {
            if (o.error instanceof ForbiddenError) throw o.error;
            logFailure("map account", setup.id, o.error);
          }
          results.push({
            accountId: o.accountId,
            name: o.name,
            brand,
            ok: !("error" in o),
            ...("error" in o ? { message: failureMessage(o.error, setup.name) } : {}),
          });
        }
      }
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: CONNECT_FORBIDDEN };
      throw error;
    }
    // The page lists the accounts as connected now.
    if (results.some((r) => r.ok)) refresh();
    return { results };
  },
);
