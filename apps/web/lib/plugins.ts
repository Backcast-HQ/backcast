// The host services the installed plugins set (packages/plugin-api). The core ships no plugins, so
// on a self-hosted install every service is unset and the core's defaults apply. This is the one
// place the web app reads `@backcast/plugins`.
import { resolveHostServices, type HostServices, type SlugVerdict } from "@backcast/plugin-api";
import { plugins } from "@backcast/plugins";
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
