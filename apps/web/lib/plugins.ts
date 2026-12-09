// The host services the installed plugins set (packages/plugin-api). The core ships no plugins, so
// on a self-hosted install every service is unset and the core's defaults apply. This is the one
// place the web app reads `@backcast/plugins`.
import { lockActiveBrandCount, type MembershipRole, type ScopedTx } from "@backcast/db";
import {
  resolveHostServices,
  type BrandAllowance,
  type HostLink,
  type HostServices,
  type HostWorkspace,
  type SlugVerdict,
} from "@backcast/plugin-api";
import { plugins } from "@backcast/plugins";
import { safeLink, safeLinks } from "./host-links.ts";
import { RESERVED_WORKSPACE_LABELS, sharedLabel, workspaceDomain } from "./workspace-hosts.ts";

let services: HostServices | undefined;

/** The host services, resolved once. Throws PluginConflictError if two plugins set one service. */
export function hostServices(): HostServices {
  services ??= resolveHostServices(plugins);
  return services;
}

/**
 * Whether a new workspace may take `slug`, already the right shape. With workspace subdomains the
 * shared host's label is kept (its host serves sign-in, not a workspace), and so are the labels
 * mail, DNS and browsers look up on their own (RESERVED_WORKSPACE_LABELS); then a host's
 * slugPolicy, if one is set, has its say.
 */
export async function workspaceSlugAllowed(slug: string): Promise<SlugVerdict> {
  const config = workspaceDomain();
  if (config && slug === sharedLabel(config)) {
    return { ok: false, reason: "That address is kept for signing in. Try another." };
  }
  if (config && RESERVED_WORKSPACE_LABELS.has(slug)) {
    return {
      ok: false,
      reason: "That address is reserved for email and web services. Try another.",
    };
  }
  const policy = hostServices().slugPolicy;
  return policy ? await policy(slug) : { ok: true };
}

/**
 * Whether the workspace may add a brand: always, unless a host's brandAllowance says otherwise.
 * Run inside the transaction that adds the brand. With the service set, the workspace's row is
 * locked first and its active brands counted, so a second add waits for this one to finish and
 * two at once can't both pass a limit. A refusal's action link is dropped unless it's safe to
 * show. A service that throws fails the request.
 */
export async function brandAllowed(
  tx: ScopedTx,
  workspace: HostWorkspace,
): Promise<BrandAllowance> {
  const allowance = hostServices().brandAllowance;
  if (!allowance) return { ok: true };
  const active = await lockActiveBrandCount(tx, workspace.id);
  const verdict = await allowance({ id: workspace.id, slug: workspace.slug }, active);
  if (verdict.ok) return { ok: true };
  const reason = typeof verdict.reason === "string" && verdict.reason.trim() ? verdict.reason : "";
  const action = safeLink(verdict.action);
  const refused = { ok: false as const, reason: reason || "This workspace can't add a brand." };
  return action ? { ...refused, action } : refused;
}

/**
 * The links a host adds to the workspace's menu for a member with `role`: none without a
 * workspaceLinks service. Links that aren't safe to show are dropped. A service that throws is
 * logged and adds no links, so the menu still works.
 */
export async function workspaceLinks(
  workspace: HostWorkspace,
  role: MembershipRole,
): Promise<HostLink[]> {
  const links = hostServices().workspaceLinks;
  if (!links) return [];
  try {
    return safeLinks(await links({ id: workspace.id, slug: workspace.slug }, role));
  } catch (error) {
    console.error("The host's workspaceLinks service failed:", error);
    return [];
  }
}
