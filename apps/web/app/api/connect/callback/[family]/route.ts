// Where a platform sends the person back after they approve (or refuse) access. The state must be
// signed, unexpired, unused, paired with this browser's nonce cookie and started by this session;
// then the code is traded for credentials, which are checked and saved exactly as pasted ones are,
// and the person goes on to pick an account. Nothing from the platform reaches a URL or the page.
// A "Connect Google" sign-in saves a login for each chosen product Google granted, and goes on to
// pick accounts for all of them. A Facebook Pages sign-in saves an Instagram login from the same
// grant too, so choosing a Page offers its linked Instagram account in the same step (ADR 0046).
import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "../../../../../lib/auth.ts";
import { addLogin, signInFailure } from "../../../../../lib/connect.ts";
import { connectDeps, ForbiddenError, logFailure } from "../../../../../lib/connect-server.ts";
import { providerSetup } from "../../../../../lib/connectors.ts";
import { getVault } from "../../../../../lib/db.ts";
import { signInApp } from "../../../../../lib/sign-in-apps.ts";
import {
  claimedNonce,
  exchangeCode,
  missingScopes,
  OAUTH_PROVIDERS,
  pkceVerifier,
  shopifyCallbackValid,
  verifyState,
  type Granted,
  type OAuthFamily,
} from "../../../../../lib/oauth.ts";
import {
  oauthCookie,
  OAUTH_COOKIE_PATH,
  redirectUri,
  stateSecret,
  useNonce,
} from "../../../../../lib/oauth-server.ts";
import { readOnly } from "../../../../../lib/workspace-access.ts";
import { inWorkspace, requireWorkspace } from "../../../../../lib/workspace.ts";
import { publicUrl, workspaceUrl } from "../../../../../lib/workspace-hosts.ts";

export const dynamic = "force-dynamic";

const FAMILIES = new Set<string>([
  "google",
  "meta",
  "shopify",
  "tiktok",
  "tiktok-account",
  "linkedin",
  "klaviyo",
  "microsoft",
  "pinterest",
  "snapchat",
  "reddit",
  "amazon",
  "criteo",
  "adroll",
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ family: string }> },
) {
  const { family } = await params;
  const query = request.nextUrl.searchParams;
  const claimed = claimedNonce(query.get("state") ?? "");
  const nonce = claimed ? request.cookies.get(oauthCookie(claimed))?.value : undefined;
  // The cookie goes whatever happens next: a state works once.
  const done = (url: URL | string) => {
    const response = NextResponse.redirect(publicUrl(url, request.url));
    if (claimed)
      response.cookies.set(oauthCookie(claimed), "", { path: OAUTH_COOKIE_PATH, maxAge: 0 });
    return response;
  };
  if (!FAMILIES.has(family)) return done("/");
  const session = await getAuth().api.getSession({ headers: request.headers });
  if (!session) return done("/sign-in");
  const state = verifyState(query.get("state") ?? "", stateSecret(), {
    nonce,
    userId: session.user.id,
    sessionId: session.session.id,
    now: new Date(),
  });
  if (!state || OAUTH_PROVIDERS[state.provider]?.family !== family) return done("/");
  if (!useNonce(state.nonce, state.expires * 1000)) return done("/");

  // No brand: a login added on Integrations, whose accounts are mapped to brands after.
  const brandPath = (path: string) =>
    publicUrl(workspaceUrl(state.workspaceSlug, `/b/${state.brandId}${path}`), request.url);
  // Integrations' Google row, where a sign-in for several products with no brand starts and ends.
  const integrations = () => {
    const url = publicUrl(workspaceUrl(state.workspaceSlug, "/settings/integrations"), request.url);
    url.hash = "google";
    return url;
  };
  const back = (outcome: string) => {
    const url = state.brandId
      ? brandPath(`/connections/new${state.products ? "/google" : ""}`)
      : state.products
        ? integrations()
        : publicUrl(
            workspaceUrl(state.workspaceSlug, "/settings/integrations/logins/new"),
            request.url,
          );
    if (state.products) {
      if (state.brandId) for (const p of state.products) url.searchParams.append("product", p);
    } else url.searchParams.set("provider", state.provider);
    url.searchParams.set("oauth", outcome);
    return done(url);
  };
  const setup = providerSetup(state.provider);
  // TikTok names it auth_code (and sends code too).
  const code = query.get("code") ?? query.get("auth_code");
  if (!setup) return back("failed");
  // LinkedIn refuses scopes its app has no product for (a LinkedIn Pages sign-in through an app
  // without the Community Management API, ADR 0052): say what the app lacks, not that it was
  // canceled.
  if (family === "linkedin" && query.get("error") === "unauthorized_scope_error") {
    return back("product");
  }
  if (query.get("error") || !code) return back("denied");

  let ctx: Awaited<ReturnType<typeof requireWorkspace>>;
  try {
    ctx = await requireWorkspace(state.workspaceSlug);
  } catch {
    // No longer a member (Next's 404 or sign-in redirect): leave, clearing the cookie.
    return done("/");
  }
  // A host made the workspace read only since the sign-in started: add nothing.
  if (await readOnly(ctx.workspace)) return back("read_only");
  // The same app the sign-in started with; gone if it was removed meanwhile.
  const app = await inWorkspace(ctx, (tx) => signInApp(tx, getVault(), state.provider, state.app));
  if (!app) return back("failed");
  if (
    app.family === "shopify" &&
    (!shopifyCallbackValid(query, app.clientSecret) || query.get("shop") !== state.shop)
  ) {
    return back("failed");
  }

  const deps = connectDeps(ctx);
  if (state.products) {
    let granted: Granted;
    try {
      granted = await exchangeCode(deps.http, state.provider, app, code, redirectUri("google"), {});
    } catch (error) {
      logFailure("oauth sign-in", "google", error);
      return back("failed");
    }
    // One login per product (a login serves one provider's connections, ADR 0010), each from the
    // same grant. A product Google didn't grant, or whose login fails, is skipped with a reason.
    // For a brand, its accounts are picked next; from Integrations, each login's are mapped to
    // brands from the Google row.
    const next = state.brandId ? brandPath("/connections/new/google/accounts") : integrations();
    for (const product of state.products) {
      const setup = providerSetup(product);
      if (!setup) continue;
      if (missingScopes(product, granted.scopes).length > 0) {
        next.searchParams.append("skip", `${product}:scope`);
        continue;
      }
      try {
        const loginId = await addLogin(deps, setup, granted.credentials, {
          expiresAt: granted.expiresAt,
          ...(granted.scopes ? { grantedScopes: granted.scopes } : {}),
        });
        next.searchParams.append("login", loginId);
      } catch (error) {
        if (error instanceof ForbiddenError) return back("forbidden");
        const outcome = signInFailure(error);
        if (outcome === "failed") logFailure("oauth sign-in", product, error);
        next.searchParams.append("skip", `${product}:${outcome}`);
      }
    }
    return done(next);
  }

  let loginId: string;
  // The Instagram login a Facebook Pages sign-in saves beside it, or why it couldn't.
  let instagram: { loginId: string } | { skipped: string } | null = null;
  try {
    const granted = await exchangeCode(
      deps.http,
      state.provider,
      app,
      code,
      redirectUri(family as OAuthFamily),
      {
        ...(state.shop ? { shop: state.shop } : {}),
        ...(state.region ? { region: state.region } : {}),
        ...(family === "klaviyo" ? { codeVerifier: pkceVerifier(state.nonce, stateSecret()) } : {}),
      },
    );
    // Google's consent screen lets people untick a scope: say so rather than save a login that
    // can't read the product.
    if (missingScopes(state.provider, granted.scopes).length > 0) return back("scope");
    loginId = await addLogin(
      deps,
      setup,
      granted.credentials,
      family === "shopify"
        ? { grantedTo: app.clientId, expiresAt: granted.expiresAt }
        : {
            expiresAt: granted.expiresAt,
            ...(granted.scopes ? { grantedScopes: granted.scopes } : {}),
          },
    );
    const instagramSetup = state.provider === "facebook-pages" ? providerSetup("instagram") : null;
    if (instagramSetup) {
      // Its own login (a login serves one provider, ADR 0010), from the same grant. A grant that
      // reaches no Instagram account, or lacks its scopes, saves none: the Pages still go on.
      try {
        instagram = {
          loginId: await addLogin(deps, instagramSetup, granted.credentials, {
            expiresAt: granted.expiresAt,
          }),
        };
      } catch (error) {
        if (error instanceof ForbiddenError) throw error;
        const outcome = signInFailure(error);
        if (outcome === "failed") logFailure("oauth sign-in", "instagram", error);
        instagram = { skipped: outcome };
      }
    }
  } catch (error) {
    if (error instanceof ForbiddenError) return back("forbidden");
    const outcome = signInFailure(error);
    if (outcome === "failed") logFailure("oauth sign-in", state.provider, error);
    return back(outcome);
  }
  if (state.brandId && instagram) {
    const next = brandPath(`/connections/new/${loginId}`);
    if ("loginId" in instagram) next.searchParams.set("instagram", instagram.loginId);
    else next.searchParams.set("skip", `instagram:${instagram.skipped}`);
    return done(next);
  }
  return done(
    workspaceUrl(
      state.workspaceSlug,
      state.brandId
        ? `/b/${state.brandId}/connections/new/${loginId}`
        : `/settings/integrations/logins/${loginId}`,
    ),
  );
}
