// The hosts a session held to one workspace can be on (ADR 0063, 0064): a workspace's custom domain,
// and where identity providers sign people in, the workspace's own host and the shared one. Each says
// which workspace it serves, so a session is only ever looked for where it was made to count.
import type { SystemDatabase } from "@backcast/db";
import { matchCustomHost } from "./custom-host.ts";
import { ssoOn } from "./sso-on.ts";
import { classifyHost, workspaceDomain, workspaceOrigin } from "./workspace-hosts.ts";

export interface Place {
  /** Lowercase, with no port. */
  host: string;
  origin: string;
  /** The workspace it serves: null on the shared host alone, which serves them all. */
  workspaceId: string | null;
  slug: string | null;
  /** A domain someone else runs, where nothing but a session made for it counts. */
  custom: boolean;
}

/** A place that serves one workspace: anywhere but the shared host. */
export type WorkspacePlace = Place & { workspaceId: string; slug: string };

type Workspaces = Pick<SystemDatabase, "workspaceIdBySlug">;

/** The shared host, by its public address: what a request there says of itself isn't asked. */
export function sharedPlace(): Place | null {
  const base = URL.parse(process.env.BACKCAST_BASE_URL ?? "");
  if (!base) return null;
  return {
    host: base.hostname,
    origin: base.origin,
    workspaceId: null,
    slug: null,
    custom: false,
  };
}

/** The workspace's own host with workspace subdomains, or null without them. */
export function ownPlace(workspace: { id: string; slug: string }): WorkspacePlace | null {
  const config = workspaceDomain();
  if (!config) return null;
  const origin = workspaceOrigin(config, workspace.slug);
  return {
    host: new URL(origin).hostname,
    origin,
    workspaceId: workspace.id,
    slug: workspace.slug,
    custom: false,
  };
}

/**
 * The place a host name is, or null for one where no such session counts: with no identity
 * providers, everywhere but a custom domain. Rejects when whose domain it is can't be told.
 */
export async function placeAt(
  host: string | null,
  system: () => Workspaces,
): Promise<Place | WorkspacePlace | null> {
  const at = await matchCustomHost(host);
  if (at) return { ...at, custom: true };
  if (!ssoOn()) return null;
  const config = workspaceDomain();
  const where = config ? classifyHost(config, host) : ({ kind: "shared" } as const);
  if (where.kind === "shared") return sharedPlace();
  if (where.kind === "none") return null;
  const id = await system().workspaceIdBySlug(where.slug);
  return id ? ownPlace({ id, slug: where.slug }) : null;
}

export const servesOne = (place: Place | null): place is WorkspacePlace =>
  place !== null && place.workspaceId !== null && place.slug !== null;
