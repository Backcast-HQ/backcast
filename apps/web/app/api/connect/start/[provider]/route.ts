// Starts signing in with a platform to add a login: checks the person may add connections to the
// brand (or, with no brand, from Integrations: to the workspace, mapped to brands after), then sends them to the platform with a signed state and a nonce cookie. `google` with
// `product` parameters is "Connect Google": one sign-in for every chosen product's scopes.
import { getBrand } from "@backcast/db";
import { NextResponse, type NextRequest } from "next/server";
import { canManageConnections } from "../../../../../lib/connections.ts";
import { providerSetup, shopDomain } from "../../../../../lib/connectors.ts";
import { sharedSignIn } from "../../../../../lib/session.ts";
import { getVault } from "../../../../../lib/db.ts";
import { signInApp } from "../../../../../lib/sign-in-apps.ts";
import {
  AMAZON_REGIONS,
  authorizeUrl,
  googleProducts,
  googleScopes,
  newNonce,
  OAUTH_PROVIDERS,
  pkceChallenge,
  pkceVerifier,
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
import { readOnly } from "../../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../../lib/workspace.ts";
import { returnTo } from "../../../../../lib/connect-return.ts";
import { publicUrl } from "../../../../../lib/workspace-hosts.ts";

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
  // The workspace app to sign in through (absent: the server's own Google client).
  const appId = query.get("app") || undefined;
  const forBrand = brandId !== "";
  // "Connect Google": the products chosen, in a fixed order. One that isn't Google's starts nothing.
  // With no brand (Integrations), a sheet's is left out: a sheet's login is named per brand, by
  // its link.
  const products =
    provider === "google"
      ? googleProducts(query.getAll("product")).filter((p) => forBrand || !providerSetup(p)?.source)
      : null;
  const first = products ? (products[0] ?? "ga4") : provider;
  // No brand: a login added on Integrations, never a sheet's.
  const brandless = products !== null || !providerSetup(first)?.source;
  if (
    !Object.hasOwn(OAUTH_PROVIDERS, first) ||
    !slug ||
    (forBrand ? !UUID.test(brandId) : !brandless)
  ) {
    return notFound();
  }
  if (appId !== undefined && !UUID.test(appId)) return notFound();
  const session = await sharedSignIn(request.headers, null);
  if (!session) return NextResponse.redirect(publicUrl("/sign-in", request.url));
  const ctx = await requireWorkspace(slug);
  const app = await inWorkspace(ctx, async (tx, role) =>
    canManageConnections(role) && (!forBrand || (await getBrand(tx, brandId)) !== null)
      ? signInApp(tx, getVault(), first, appId)
      : null,
  );
  if (!app) return notFound();
  if (products) app.scopes = googleScopes(products);

  // On the custom domain it started from (proxy.ts says which), if that's this workspace's.
  const home = await returnTo(ctx.workspace.slug, query.get("from"), request.url);
  const back = home.url(
    forBrand
      ? `/b/${brandId}/connections/new${products ? "/google" : ""}`
      : products
        ? "/settings/integrations"
        : "/settings/integrations/logins/new",
  );
  if (!products) back.searchParams.set("provider", provider);
  // Integrations opens the Google row, where its sign-in is.
  if (!forBrand && products) back.hash = "google";
  // Nothing ticked: back to the list, which says so.
  if (products?.length === 0) {
    back.searchParams.set("oauth", "none");
    return NextResponse.redirect(back);
  }
  // A read-only workspace adds no connections: back to the page, which says why.
  if (await readOnly(ctx.workspace)) {
    back.searchParams.set("oauth", "read_only");
    return NextResponse.redirect(back);
  }
  const shop = shopDomain(query.get("shop")?.trim() ?? "") || undefined;
  if (app.family === "shopify" && (!shop || !SHOP_DOMAIN.test(shop))) {
    back.searchParams.set("oauth", "shop");
    return NextResponse.redirect(back);
  }

  // Login with Amazon grants per region: the one the person picked, North America unless said.
  const region =
    app.family === "amazon"
      ? (AMAZON_REGIONS.find((r) => r === query.get("region")?.toUpperCase()) ?? "NA")
      : undefined;

  const nonce = newNonce();
  const state = signState(
    {
      provider: first,
      workspaceSlug: ctx.workspace.slug,
      ...(forBrand ? { brandId } : {}),
      userId: session.userId,
      sessionId: session.sessionId,
      nonce,
      expires: Math.floor(Date.now() / 1000) + STATE_TTL_SECONDS,
      ...(shop ? { shop } : {}),
      ...(region ? { region } : {}),
      ...(app.appId ? { app: app.appId } : {}),
      ...(products ? { products } : {}),
      ...(home.from ? { from: home.from } : {}),
    },
    stateSecret(),
  );
  const response = NextResponse.redirect(
    authorizeUrl(
      first,
      app,
      redirectUri(app.family),
      state,
      shop,
      app.family === "klaviyo" ? pkceChallenge(pkceVerifier(nonce, stateSecret())) : undefined,
      region,
    ),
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
