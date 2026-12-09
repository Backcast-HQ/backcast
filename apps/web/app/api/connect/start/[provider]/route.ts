// Starts signing in with a platform to add a login: checks the person may add connections to the
// client, then sends them to the platform with a signed state and a nonce cookie.
import { getClient } from "@backcast/db";
import { NextResponse, type NextRequest } from "next/server";
import { canManageConnections } from "../../../../../lib/connections.ts";
import { shopDomain } from "../../../../../lib/connectors.ts";
import { getAuth } from "../../../../../lib/auth.ts";
import {
  authorizeUrl,
  newNonce,
  oauthApp,
  SHOP_DOMAIN,
  signState,
  STATE_TTL_SECONDS,
} from "../../../../../lib/oauth.ts";
import {
  oauthCookie,
  OAUTH_COOKIE_PATH,
  redirectUri,
  secureCookies,
  stateSecret,
} from "../../../../../lib/oauth-server.ts";
import { inWorkspace, requireWorkspace } from "../../../../../lib/workspace.ts";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new NextResponse("Not found", { status: 404 });

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;
  const query = request.nextUrl.searchParams;
  const slug = query.get("slug") ?? "";
  const clientId = query.get("clientId") ?? "";
  const app = oauthApp(provider);
  if (!app || !slug || !UUID.test(clientId)) return notFound();
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return NextResponse.redirect(new URL("/sign-in", request.url));
  const ctx = await requireWorkspace(slug);
  const allowed = await inWorkspace(
    ctx,
    async (tx, role) => canManageConnections(role) && (await getClient(tx, clientId)) !== null,
  );
  if (!allowed) return notFound();

  const back = new URL(`/w/${ctx.workspace.slug}/c/${clientId}/connections/new`, request.url);
  back.searchParams.set("provider", provider);
  const shop = shopDomain(query.get("shop")?.trim() ?? "") || undefined;
  if (app.family === "shopify" && (!shop || !SHOP_DOMAIN.test(shop))) {
    back.searchParams.set("oauth", "shop");
    return NextResponse.redirect(back);
  }

  const nonce = newNonce();
  const state = signState(
    {
      provider,
      workspaceSlug: ctx.workspace.slug,
      clientId,
      userId: session.user.id,
      sessionId: session.session.id,
      nonce,
      expires: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
      ...(shop ? { shop } : {}),
    },
    stateSecret(),
  );
  const response = NextResponse.redirect(
    authorizeUrl(provider, app, redirectUri(app.family), state, shop),
  );
  response.cookies.set(oauthCookie(nonce), nonce, {
    httpOnly: true,
    secure: secureCookies(),
    // Lax, so the cookie comes back on the platform's top-level redirect to the callback.
    sameSite: "lax",
    path: OAUTH_COOKIE_PATH,
    maxAge: STATE_TTL_SECONDS,
  });
  return response;
}
