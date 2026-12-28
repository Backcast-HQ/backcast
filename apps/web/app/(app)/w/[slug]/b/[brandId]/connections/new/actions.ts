"use server";

import { asError, workspaceAction } from "../../../../../../../../lib/workspace-action.ts";
import { addedConnectionsPath } from "../../../../../../../../lib/added-connections.ts";
import { parseSpreadsheetId } from "@backcast/connector-sheets";
import { getBrand, getLogin } from "@backcast/db";
import { refresh } from "next/cache";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import {
  addLogin,
  connectAccounts,
  failureMessage,
  readCredentials,
  typedAccountId,
  type ConnectOutcome,
  type ProviderSetup,
} from "../../../../../../../../lib/connect.ts";
import {
  connectDeps,
  ForbiddenError,
  logFailure,
} from "../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../lib/connectors.ts";
import { connectCsv, readCsv } from "../../../../../../../../lib/csv-source.ts";
import {
  connectHttp,
  readHttpLogin,
  TEST_LIMIT,
  testHttp,
  type HttpTest,
} from "../../../../../../../../lib/http-source.ts";
import { rateLimiter } from "../../../../../../../../lib/rate-limits.ts";
import { GOOGLE_PRODUCTS } from "../../../../../../../../lib/oauth.ts";
import { picksByLogin } from "../../../../../../../../lib/pickable-accounts.ts";
import { connectSheet, readSheet } from "../../../../../../../../lib/sheet-source.ts";
import { PASTED_SHOPIFY_APP } from "../../../../../../../../lib/shopify-webhooks.ts";
import { postedMapping, type SourceRead } from "../../../../../../../../lib/table-mapping.ts";
import {
  inWorkspace,
  requireWorkspace,
  type WorkspaceContext,
} from "../../../../../../../../lib/workspace.ts";
import { workspacePath } from "../../../../../../../../lib/workspace-hosts.ts";
import type { ActionResult } from "../../../../../../../../lib/action-result.ts";

export interface ConnectFormState extends ActionResult {
  /** What was typed in the fields that aren't secret, to fill them in again. Never a secret. */
  values?: Record<string, string>;
}

const FORBIDDEN = "Only owners and admins can add connections.";

const target = z.object({ slug: z.string().min(1), brandId: z.uuid(), provider: z.string() });

/**
 * The workspace, if the person may add connections in it; otherwise null. A brand that isn't
 * there (deleted meanwhile, or a wrong id) is a 404, not a refusal.
 */
async function managing(slug: string, brandId: string): Promise<WorkspaceContext | null> {
  const ctx = await requireWorkspace(slug);
  const found = await inWorkspace(ctx, async (tx, role) =>
    canManageConnections(role) ? (await getBrand(tx, brandId)) !== null : "forbidden",
  );
  if (found === "forbidden") return null;
  if (!found) notFound();
  return ctx;
}

/**
 * Step one: the pasted credentials. The server proves them against the platform and saves them as
 * a login, sealed; then the person picks an account. On a failure the form comes back with a
 * message and only its non-secret fields filled in.
 */
export const addLoginAction = workspaceAction(
  asError,
  async function addLoginAction(
    _prev: ConnectFormState,
    form: FormData,
  ): Promise<ConnectFormState> {
    const parsed = target.safeParse(Object.fromEntries(form));
    const setup = parsed.success ? providerSetup(parsed.data.provider) : undefined;
    if (!parsed.success || !setup) return { error: "That platform can't be connected." };
    const { slug, brandId } = parsed.data;
    const values = Object.fromEntries(
      setup.fields
        .filter((f) => !f.secret)
        .map((f) => [f.name, String(form.get(f.name) ?? "").trim()]),
    );
    const ctx = await managing(slug, brandId);
    if (!ctx) return { error: FORBIDDEN };
    let loginId: string;
    try {
      const pasted = readCredentials(setup, Object.fromEntries(form));
      loginId = await addLogin(
        connectDeps(ctx),
        setup,
        pasted,
        // A pasted Shopify token is the store's own custom app's, not the sign-in app's: marked so
        // the sign-in app's shop/redact leaves it alone (lib/shopify-webhooks.ts). A pasted client
        // ID names its app already, and the login refreshes with it.
        setup.id === "shopify" && pasted.clientId === undefined
          ? { grantedTo: PASTED_SHOPIFY_APP }
          : {},
      );
    } catch (error) {
      // A 404 or redirect from the role check is Next's to handle, not a platform failure.
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: FORBIDDEN };
      logFailure("add login", setup.id, error);
      return { error: failureMessage(error, setup.name), values };
    }
    redirect(workspacePath(slug, `/b/${brandId}/connections/new/${loginId}`));
  },
);

export interface SheetFormState extends ActionResult {
  /** The link as typed, to fill it in again. */
  link?: string;
  /** The tab or file read, its columns and samples: the mapping step. */
  read?: SourceRead;
}

const sheetTarget = target.extend({
  loginId: z.uuid(),
  link: z.string().trim().min(1).max(2000),
  tab: z.string().max(200).optional(),
  /** The spreadsheet the tab list came from: a tab only means something with its own sheet. */
  readId: z.string().max(200).optional(),
});

/** Reads the linked tab or file with the saved login, for the wizard's mapping step. */
async function readSource(
  ctx: WorkspaceContext,
  setup: ProviderSetup,
  loginId: string,
  link: string,
  tab: string | undefined,
): Promise<SourceRead> {
  if (setup.id === "csv") {
    const file = await readCsv(connectDeps(ctx), setup, loginId, link);
    return { id: file.url, title: file.name, tabs: [], tab: null, preview: file.preview };
  }
  const sheet = await readSheet(connectDeps(ctx), setup, loginId, link, tab);
  const { spreadsheetId: id, title, tabs, tab: read, preview } = sheet;
  return { id, title, tabs, tab: read, preview };
}

/**
 * The wizard's first step: read the linked tab's (or file's) header and top rows with the saved
 * login, for the person to say what each column holds. Saves nothing.
 */
export const readSheetAction = workspaceAction(
  asError,
  async function readSheetAction(_prev: SheetFormState, form: FormData): Promise<SheetFormState> {
    const raw = Object.fromEntries(form);
    const link = typeof raw.link === "string" ? raw.link : "";
    const parsed = sheetTarget.safeParse(raw);
    if (!parsed.success) return { error: "Paste the link.", link };
    const { slug, brandId, provider, loginId, tab, readId } = parsed.data;
    const setup = providerSetup(provider);
    if (setup?.source !== "table") return { error: "That platform can't be connected." };
    const ctx = await managing(slug, brandId);
    if (!ctx) return { error: FORBIDDEN };
    // A new link starts on its own first tab, not the tab picked from the last one.
    const sameSheet = readId !== undefined && readId === parseSpreadsheetId(link);
    try {
      return {
        link,
        read: await readSource(ctx, setup, loginId, link, sameSheet && tab ? tab : undefined),
      };
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: FORBIDDEN };
      logFailure("read table", setup.id, error);
      return { error: failureMessage(error, setup.name), link };
    }
  },
);

/** The wizard's last step: checks the mapping against the source as it is now, then connects. */
export const connectSheetAction = workspaceAction(
  asError,
  async function connectSheetAction(prev: SheetFormState, form: FormData): Promise<SheetFormState> {
    const parsed = sheetTarget.safeParse(Object.fromEntries(form));
    if (!parsed.success) return { ...prev, error: "Read the columns first." };
    const { slug, brandId, provider, loginId, link, tab } = parsed.data;
    const setup = providerSetup(provider);
    if (setup?.source !== "table") return { error: "That platform can't be connected." };
    // A spreadsheet's mapping is for one of its tabs.
    if (setup.id !== "csv" && !tab) return { ...prev, error: "Read the sheet's columns first." };
    const ctx = await managing(slug, brandId);
    if (!ctx) return { error: FORBIDDEN };
    let connectionId: string;
    try {
      const deps = connectDeps(ctx);
      const posted = postedMapping(form);
      connectionId =
        setup.id === "csv"
          ? await connectCsv(deps, setup, brandId, loginId, { link, ...posted })
          : await connectSheet(deps, setup, brandId, loginId, { link, tab: tab ?? "", ...posted });
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { ...prev, error: FORBIDDEN };
      logFailure("connect table", setup.id, error);
      return { ...prev, error: failureMessage(error, setup.name) };
    }
    // Back to the list, which shows the new connection wherever it sorts.
    redirect(
      addedConnectionsPath(workspacePath(slug, `/b/${brandId}/connections`), [connectionId]),
    );
  },
);

export interface PickFormState extends ActionResult {
  /** How each account went, when some connected and some didn't. Names are shown as text. */
  results?: { accountId: string; name: string; ok: boolean; message?: string }[];
  /** The accounts to keep ticked: the ones that failed. */
  accountIds?: string[];
  /** The Connections page, marking the ones that did connect as new, when some did. */
  addedHref?: string;
  /** What was typed in the account ID field, to fill it in again. */
  typed?: string;
}

type Failed = Extract<ConnectOutcome, { error: unknown }>;

const picked = target.extend({ loginId: z.uuid() });

/**
 * Step two: the accounts. Each ticked account (or the one ID typed by hand) is checked against the
 * platform and connected as its own connection. When every one connects, back to the brand's
 * connections; otherwise the page says which did and which didn't, and why.
 */
export const connectAccountsAction = workspaceAction(
  asError,
  async function connectAccountsAction(
    _prev: PickFormState,
    form: FormData,
  ): Promise<PickFormState> {
    const parsed = picked.safeParse(Object.fromEntries(form));
    const setup = parsed.success ? providerSetup(parsed.data.provider) : undefined;
    if (!parsed.success || !setup) return { error: "That platform can't be connected." };
    const { slug, brandId, loginId } = parsed.data;
    const typedField = form.get("typedId");
    const typed = typeof typedField === "string" ? typedField : undefined;
    const keep = typed === undefined ? {} : { typed };
    const ticked = form
      .getAll("accountId")
      .filter((v): v is string => typeof v === "string" && !!v);
    let ids: string[];
    try {
      ids = typed === undefined ? ticked : [typedAccountId(setup, typed)];
    } catch (error) {
      return { error: failureMessage(error, setup.name), ...keep };
    }
    if (ids.length === 0) return { error: "Tick at least one account to connect." };
    const ctx = await managing(slug, brandId);
    if (!ctx) return { error: FORBIDDEN };
    let outcomes: ConnectOutcome[];
    try {
      outcomes = await connectAccounts(connectDeps(ctx), setup, brandId, loginId, ids, {
        typed: typed !== undefined,
      });
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: FORBIDDEN };
      logFailure("connect accounts", setup.id, error);
      return { error: failureMessage(error, setup.name), accountIds: ids, ...keep };
    }
    const failed = outcomes.filter((o): o is Failed => "error" in o);
    const connected = outcomes.flatMap((o) => ("connectionId" in o ? [o.connectionId] : []));
    const list = addedConnectionsPath(workspacePath(slug, `/b/${brandId}/connections`), connected);
    // Back to the list, which shows the new connections wherever they sort.
    if (failed.length === 0) redirect(list);
    if (failed.some((o) => o.error instanceof ForbiddenError)) return { error: FORBIDDEN };
    for (const o of failed) logFailure("connect account", setup.id, o.error);
    // Some connected: the page lists them as connected now.
    if (connected.length > 0) refresh();
    if (typed !== undefined)
      return { error: failureMessage(failed[0]?.error, setup.name), ...keep };
    return {
      results: outcomes.map((o) =>
        "error" in o
          ? {
              accountId: o.accountId,
              name: o.name,
              ok: false,
              message: failureMessage(o.error, setup.name),
            }
          : { accountId: o.accountId, name: o.name, ok: true },
      ),
      accountIds: failed.map((o) => o.accountId),
      // A way to them, marked New there as after a full success.
      ...(connected.length > 0 ? { addedHref: list } : {}),
    };
  },
);

/**
 * The ticked accounts of a step that lists several logins' accounts in one form, each
 * `<login>:<account>`, for logins of the `allowed` providers only. Each login's accounts are
 * connected as its own picker would (`connectAccounts`), one login's failure stopping none. All
 * connected: back to the brand's connections. Otherwise the page says how each went, and keeps
 * the failed ones ticked.
 */
async function connectPicks(
  form: FormData,
  allowed: readonly string[],
  messages: { invalid: string; missing: string },
): Promise<PickFormState> {
  const parsed = target.omit({ provider: true }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: messages.invalid };
  const { slug, brandId } = parsed.data;
  const picks = picksByLogin(form.getAll("pick"));
  if (picks.size === 0) return { error: "Tick at least one account to connect." };
  if (picks.size > allowed.length) return { error: messages.invalid };
  const ctx = await managing(slug, brandId);
  if (!ctx) return { error: FORBIDDEN };
  const deps = connectDeps(ctx);
  const results: NonNullable<PickFormState["results"]> = [];
  const kept: string[] = [];
  const added: string[] = [];
  try {
    for (const [loginId, ids] of picks) {
      const login = await deps.write((tx) => getLogin(tx, loginId));
      const setup = login ? providerSetup(login.provider) : undefined;
      if (!login || !setup || !allowed.includes(setup.id)) return { error: messages.missing };
      let outcomes: ConnectOutcome[];
      try {
        outcomes = await connectAccounts(deps, setup, brandId, loginId, ids);
      } catch (error) {
        if (error instanceof ForbiddenError) throw error;
        unstable_rethrow(error);
        logFailure("connect accounts", setup.id, error);
        outcomes = ids.map((id) => ({ accountId: id, name: id, error }));
      }
      for (const o of outcomes) {
        if ("error" in o) {
          if (o.error instanceof ForbiddenError) throw o.error;
          logFailure("connect account", setup.id, o.error);
          kept.push(`${loginId}:${o.accountId}`);
        } else added.push(o.connectionId);
        results.push({
          accountId: `${loginId}:${o.accountId}`,
          name: `${setup.name}: ${o.name}`,
          ok: !("error" in o),
          ...("error" in o ? { message: failureMessage(o.error, setup.name) } : {}),
        });
      }
    }
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ForbiddenError) return { error: FORBIDDEN };
    throw error;
  }
  // Back to the list, which shows the new connections wherever they sort.
  if (kept.length === 0) {
    redirect(addedConnectionsPath(workspacePath(slug, `/b/${brandId}/connections`), added));
  }
  // Some connected: the page lists them as connected now.
  if (kept.length < results.length) refresh();
  return { results, accountIds: kept };
}

/** "Connect Google"'s last step: the accounts ticked for every product (`connectPicks`). */
export const connectGoogleAccountsAction = workspaceAction(
  asError,
  async function connectGoogleAccountsAction(
    _prev: PickFormState,
    form: FormData,
  ): Promise<PickFormState> {
    return connectPicks(form, GOOGLE_PRODUCTS, {
      invalid: "Those products can't be connected.",
      missing: "That Google login wasn't found. Sign in again.",
    });
  },
);

/**
 * A Meta sign-in's Pages, each with the Instagram professional account linked to it, ticked in one
 * step (ADR 0046): still a connection per Page and per Instagram account, each its own source.
 */
export const connectPageAccountsAction = workspaceAction(
  asError,
  async function connectPageAccountsAction(
    _prev: PickFormState,
    form: FormData,
  ): Promise<PickFormState> {
    return connectPicks(form, ["facebook-pages", "instagram"], {
      invalid: "Those accounts can't be connected.",
      missing: "That Meta login wasn't found. Sign in again.",
    });
  },
);

export interface HttpLoginState extends ActionResult {
  /** What was typed that isn't secret, to fill it in again. Never a secret. */
  values?: { origin: string; auth: string; token_url: string; scope: string; client_auth: string };
}

/**
 * An HTTP request login (ADR 0027): named secrets and the origin they may go to. Nothing is sent
 * anywhere yet: the wizard's test request proves it. Saved sealed, then on to the wizard.
 */
export const addHttpLoginAction = workspaceAction(
  asError,
  async function addHttpLoginAction(
    _prev: HttpLoginState,
    form: FormData,
  ): Promise<HttpLoginState> {
    const parsed = target.safeParse(Object.fromEntries(form));
    const setup = parsed.success ? providerSetup(parsed.data.provider) : undefined;
    if (!parsed.success || setup?.source !== "request") {
      return { error: "That platform can't be connected." };
    }
    const { slug, brandId } = parsed.data;
    const keep = (name: string) => String(form.get(name) ?? "").trim();
    const values = {
      origin: keep("origin"),
      auth: keep("auth"),
      token_url: keep("token_url"),
      scope: keep("scope"),
      client_auth: keep("client_auth"),
    };
    const ctx = await managing(slug, brandId);
    if (!ctx) return { error: FORBIDDEN };
    let loginId: string;
    try {
      const login = readHttpLogin(form);
      // A login is its secrets and origin: the same ones pasted again are the same login.
      loginId = await addLogin(connectDeps(ctx), setup, login as unknown as Record<string, string>);
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: FORBIDDEN };
      logFailure("add login", setup.id, error);
      return { error: failureMessage(error, setup.name), values };
    }
    redirect(workspacePath(slug, `/b/${brandId}/connections/new/${loginId}`));
  },
);

export interface HttpTestState extends ActionResult {
  test?: HttpTest;
  /** Whether the test showed a mapping's rows. */
  mapped?: boolean;
}

const httpTarget = target.extend({
  loginId: z.uuid(),
  /** The request, and for a connect the mapping, as JSON the wizard builds. */
  payload: z.string().max(4 * 1024 * 1024),
});

const testLimiter = rateLimiter(TEST_LIMIT);

function payloadOf(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The wizard's test request: one request with the saved login, its first page, and the rows a
 * mapping makes of it. Owners and admins only, within the workspace's limit. Saves nothing.
 */
export const testHttpRequestAction = workspaceAction(
  asError,
  async function testHttpRequestAction(
    _prev: HttpTestState,
    form: FormData,
  ): Promise<HttpTestState> {
    const parsed = httpTarget.safeParse(Object.fromEntries(form));
    const setup = parsed.success ? providerSetup(parsed.data.provider) : undefined;
    if (!parsed.success || setup?.source !== "request") {
      return { error: "That platform can't be connected." };
    }
    const { slug, brandId, loginId } = parsed.data;
    const payload = payloadOf(parsed.data.payload);
    if (!payload) return { error: "Backcast can't read that request." };
    const ctx = await managing(slug, brandId);
    if (!ctx) return { error: FORBIDDEN };
    try {
      const deps = connectDeps(ctx);
      const brand = await deps.write((tx) => getBrand(tx, brandId));
      const mapping = payload.mapping;
      const test = await testHttp(
        deps,
        setup,
        loginId,
        {
          request: payload.request,
          mapping,
          timeZone: typeof payload.timeZone === "string" ? payload.timeZone : undefined,
        },
        testLimiter,
        brand?.reportingTimeZone ?? "UTC",
      );
      return { test, mapped: mapping !== undefined };
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: FORBIDDEN };
      logFailure("test request", setup.id, error);
      return { error: failureMessage(error, setup.name) };
    }
  },
);

export type HttpConnectState = ActionResult;

/** The wizard's last step: the request and mapping saved as a connection, after a check. */
export const connectHttpAction = workspaceAction(
  asError,
  async function connectHttpAction(
    _prev: HttpConnectState,
    form: FormData,
  ): Promise<HttpConnectState> {
    const parsed = httpTarget.safeParse(Object.fromEntries(form));
    const setup = parsed.success ? providerSetup(parsed.data.provider) : undefined;
    if (!parsed.success || setup?.source !== "request") {
      return { error: "That platform can't be connected." };
    }
    const { slug, brandId, loginId } = parsed.data;
    const payload = payloadOf(parsed.data.payload);
    if (!payload) return { error: "Backcast can't read that request." };
    const ctx = await managing(slug, brandId);
    if (!ctx) return { error: FORBIDDEN };
    let connectionId: string;
    try {
      connectionId = await connectHttp(
        connectDeps(ctx),
        setup,
        brandId,
        loginId,
        {
          request: payload.request,
          mapping: payload.mapping,
          timeZone: typeof payload.timeZone === "string" ? payload.timeZone : "",
          name: typeof payload.name === "string" ? payload.name : "",
        },
        testLimiter,
      );
    } catch (error) {
      unstable_rethrow(error);
      if (error instanceof ForbiddenError) return { error: FORBIDDEN };
      logFailure("connect request", setup.id, error);
      return { error: failureMessage(error, setup.name) };
    }
    redirect(
      addedConnectionsPath(workspacePath(slug, `/b/${brandId}/connections`), [connectionId]),
    );
  },
);
