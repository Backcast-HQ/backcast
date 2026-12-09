"use server";

import { getBrand } from "@backcast/db";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { z } from "zod";
import {
  addLogin,
  connectAccount,
  failureMessage,
  readCredentials,
} from "../../../../../../../../lib/connect.ts";
import {
  connectDeps,
  ForbiddenError,
  logFailure,
} from "../../../../../../../../lib/connect-server.ts";
import { canManageConnections } from "../../../../../../../../lib/connections.ts";
import { providerSetup } from "../../../../../../../../lib/connectors.ts";
import { PASTED_SHOPIFY_APP } from "../../../../../../../../lib/shopify-webhooks.ts";
import {
  inWorkspace,
  requireWorkspace,
  type WorkspaceContext,
} from "../../../../../../../../lib/workspace.ts";

export interface ConnectFormState {
  error?: string;
  /** What was typed in the fields that aren't secret, to fill them in again. Never a secret. */
  values?: Record<string, string>;
  /** The account picked, to keep it picked after a failure. */
  accountId?: string;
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
export async function addLoginAction(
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
    loginId = await addLogin(
      connectDeps(ctx),
      setup,
      readCredentials(setup, Object.fromEntries(form)),
      // A pasted Shopify token is the store's own custom app's, not the sign-in app's: marked so
      // the sign-in app's shop/redact leaves it alone (lib/shopify-webhooks.ts).
      setup.id === "shopify" ? { grantedTo: PASTED_SHOPIFY_APP } : {},
    );
  } catch (error) {
    // A 404 or redirect from the role check is Next's to handle, not a platform failure.
    unstable_rethrow(error);
    if (error instanceof ForbiddenError) return { error: FORBIDDEN };
    logFailure("add login", setup.id, error);
    return { error: failureMessage(error, setup.name), values };
  }
  redirect(`/w/${slug}/b/${brandId}/connections/new/${loginId}`);
}

const picked = target.extend({ loginId: z.uuid(), accountId: z.string().min(1) });

/** Step two: the account. Checked against the platform again, then connected and linked. */
export async function connectAccountAction(
  _prev: ConnectFormState,
  form: FormData,
): Promise<ConnectFormState> {
  const parsed = picked.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Pick an account to connect." };
  const { slug, brandId, provider, loginId, accountId } = parsed.data;
  const setup = providerSetup(provider);
  if (!setup) return { error: "That platform can't be connected." };
  const ctx = await managing(slug, brandId);
  if (!ctx) return { error: FORBIDDEN };
  try {
    await connectAccount(connectDeps(ctx), setup, brandId, loginId, accountId);
  } catch (error) {
    unstable_rethrow(error);
    if (error instanceof ForbiddenError) return { error: FORBIDDEN, accountId };
    logFailure("connect account", setup.id, error);
    return { error: failureMessage(error, setup.name), accountId };
  }
  redirect(`/w/${slug}/b/${brandId}/connections`);
}
