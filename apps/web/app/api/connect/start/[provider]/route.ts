// Starts signing in with a platform to add a login: checks the person may add connections to the
// brand, then sends them to the platform with a signed state and a nonce cookie.
import { getBrand } from "@backcast/db";
import { NextResponse, type NextRequest } from "next/server";
import { canManageConnections } from "../../../../../lib/connections.ts";
import { shopDomain } from "../../../../../lib/connectors.ts";
import { getAuth } from "../../../../../lib/auth.ts";
import { getVault } from "../../../../../lib/db.ts";
import { signInApp } from "../../../../../lib/sign-in-apps.ts";
import {
  authorizeUrl,
  newNonce,
  OAUTH_PROVIDERS,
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
  const brandId = query.get("brandId") ?? "";
  // The workspace app to sign in through (absent: the server's own Google client), and for
  // Google Ads the developer token.
  const appId = query.get("app") || undefined;
  const tokenId = query.get("token") || undefined;
  if (!OAUTH_PROVIDERS[provider] || !slug || !UUID.test(brandId)) return notFound();
  if (appId !== undefined && !UUID.test(appId)) return notFound();
  if (tokenId !== undefined && !UUID.test(tokenId)) return notFound();
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return NextResponse.redirect(new URL("/sign-in", request.url));
  const ctx = await requireWorkspace(slug);
  const app = await inWorkspace(ctx, async (tx, role) =>
    canManageConnections(role) && (await getBrand(tx, brandId)) !== null
      ? signInApp(tx, getVault(), provider, appId, tokenId)
      : null,
  );
  if (!app) return notFound();

  const back = new URL(`/w/${ctx.workspace.slug}/b/${brandId}/connections/new`, request.url);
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
      brandId,
      userId: session.user.id,
      sessionId: session.session.id,
      nonce,
      expires: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
      ...(shop ? { shop } : {}),
      ...(app.appId ? { app: app.appId } : {}),
      ...(app.tokenId ? { token: app.tokenId } : {}),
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
