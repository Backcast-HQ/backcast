// Signing in through a workspace's identity provider (ADR 0064): asking it, and taking its answer.
// Everything a provider can start here is a session held to its own workspace.
import {
  newSamlRequestId,
  readSamlResponse,
  SamlRefusedError,
  samlRequestUrl,
  type SamlAnswer,
} from "@backcast/auth";
import {
  hashToken,
  ssoServiceProvider,
  type AuditGate,
  type SsoProvider,
  type SystemDatabase,
} from "@backcast/db";
import { askWithin, SSO_TIMEOUT_MS } from "@backcast/plugin-api";
import { clientOf } from "./client-address.ts";
import { HANDOFF_PATH, HANDOFF_START_PATH, returnPath } from "./handoff-paths.ts";
import { ownPlace, placeAt, servesOne, sharedPlace } from "./places.ts";
import { hostServices } from "./plugins.ts";
import { workspacePath } from "./workspace-hosts.ts";

type Store = Pick<SystemDatabase, "sso" | "workspaceIdBySlug">;

/**
 * The provider an address signs in through, or null for a password. The host's plugin says; the core
 * holds it to a provider registered for that address's domain, in the workspace it named. Whether the
 * address has an account is never looked at.
 */
export async function ssoProviderFor(
  email: string,
  system: Pick<SystemDatabase, "sso">,
): Promise<SsoProvider | null> {
  const service = hostServices().sso;
  if (!service) return null;
  try {
    const answer = await askWithin("sso", SSO_TIMEOUT_MS, () => service.providerFor(email));
    if (!answer) return null;
    const found = await system.sso.forEmail(email);
    return found?.id === answer.providerId && found.workspaceId === answer.workspaceId
      ? found
      : null;
  } catch (error) {
    console.error(
      "The host's sso.providerFor failed:",
      error instanceof Error ? error.name : "unknown",
    );
    return null;
  }
}

/**
 * Where to go once signed in, as a path on the shared host, where a provider's session starts. To the
 * workspace's custom domain if that's where they were (`host`), or to its own host with workspace
 * subdomains, that's by way of /auth/start; otherwise it's the page itself. So is a page of the shared
 * host's own (`host` names it), where that session counts already.
 */
async function afterProvider(
  provider: SsoProvider,
  { host, next }: { host: string | null; next: string | null },
  system: Store,
): Promise<string> {
  const path = returnPath(next);
  const asked = host ? await placeAt(host, () => system).catch(() => null) : null;
  // By name: any host nobody knows, such as a custom domain since removed, is placed there too.
  if (asked?.workspaceId === null && asked.host === host && path !== "/") return path;
  const to =
    servesOne(asked) && asked.workspaceId === provider.workspaceId
      ? asked
      : ownPlace({ id: provider.workspaceId, slug: provider.workspaceSlug });
  if (!to) return path === "/" ? workspacePath(provider.workspaceSlug) : path;
  return `${HANDOFF_START_PATH}?${new URLSearchParams({ host: to.host, next: path }).toString()}`;
}

/**
 * Asks the provider to sign in the browser that holds `state`, and answers where to send it. Only the
 * state's hash is kept, with where to go after: nothing of either is sent to the provider.
 */
export async function askProvider(
  provider: SsoProvider,
  state: string,
  back: { host: string | null; next: string | null },
  system: Store,
): Promise<string> {
  const id = newSamlRequestId();
  await system.sso.ask({
    id,
    providerId: provider.id,
    workspaceId: provider.workspaceId,
    stateHash: hashToken(state),
    returnPath: await afterProvider(provider, back, system),
  });
  return samlRequestUrl(provider, ssoServiceProvider(provider.id), id);
}

/** Said to everyone a provider's answer doesn't sign in. The reason is only in the server's log. */
export const SSO_REFUSED = "/sign-in?error=sso_refused";

function seeOther(location: string): Response {
  return new Response(null, {
    status: 303,
    headers: { location, "cache-control": "no-store", "referrer-policy": "same-origin" },
  });
}

/** A response is at most 256 KB, more in base64, percent-encoded. */
const MAX_BODY = 512 * 1024;

/** The body as text, or null past MAX_BODY, however long it said it was. */
async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

export interface AnswerDeps {
  system: Store;
  audit: Pick<AuditGate, "system">;
  log?: (message: string, detail: Record<string, string>) => void;
}

/**
 * POST /auth/sso/acs/<provider> on the shared host: another site's form, so it brings no cookies and
 * can't say which browser asked. It ends in a one-use token for the browser that did, which presents
 * it with its state at /auth/handoff, where it's settled who they are (lib/handoff.ts). Any RelayState
 * is ignored: where to go was saved when we asked.
 */
export async function takeAnswer(
  request: Request,
  providerId: string,
  deps: AnswerDeps,
): Promise<Response> {
  const provider = await deps.system.sso.byId(providerId);
  const shared = sharedPlace();
  if (!provider || !shared) return new Response("Not found", { status: 404 });
  const logs = async () => (await deps.audit.system(provider.workspaceId)) !== null;
  const refused = async (why: string): Promise<Response> => {
    // For whoever runs the install: never the address, or anything else the message claimed.
    (deps.log ?? ((m, d) => console.warn(m, d)))("a SAML sign-in was refused", {
      provider: provider.id,
      why,
    });
    if (await logs()) await deps.system.sso.noteRefused(provider, clientOf(request));
    return seeOther(SSO_REFUSED);
  };
  const type = request.headers.get("content-type") ?? "";
  if (!/^application\/x-www-form-urlencoded\b/i.test(type)) return refused("not a form");
  const body = await readBody(request);
  if (body === null) return refused("too big");
  const sent = new URLSearchParams(body).getAll("SAMLResponse");
  if (sent.length !== 1) return refused("not one SAMLResponse");
  let answer: SamlAnswer;
  try {
    answer = await readSamlResponse(provider, ssoServiceProvider(provider.id), sent[0] ?? "");
  } catch (error) {
    if (!(error instanceof SamlRefusedError)) throw error;
    return refused(error.message);
  }
  const token = await deps.system.sso.answered(provider, answer, shared.host);
  if (!token) {
    return refused(
      "its request isn't ours, is spent or late, or its address isn't one it may give",
    );
  }
  // In the fragment, as every handoff's (lib/handoff.ts).
  return seeOther(`${HANDOFF_PATH}#${token}`);
}
