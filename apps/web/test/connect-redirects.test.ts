// The connect routes' redirects go to the install's public address (BACKCAST_BASE_URL), never the
// request's own URL. The standalone server builds that from the address it binds (HOSTNAME=0.0.0.0
// in the Docker image), and a browser sent there has no session: it landed on
// http://0.0.0.0:3000/sign-in after connecting a Google account (#185). The session is mocked.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCustomHosts } from "../lib/custom-host.ts";

const PUBLIC = "http://localhost:3000";
const BOUND = "http://0.0.0.0:3000";
const SECRET = "s".repeat(32);
const BRAND = "11111111-1111-4111-8111-111111111111";
const session = { user: { id: "user-1" }, session: { id: "session-1" } };
let signedIn: typeof session | null = null;

vi.mock("server-only", () => ({}));
vi.mock("../lib/auth.ts", () => ({
  getAuth: () => ({ api: { getSession: async () => signedIn } }),
}));

beforeEach(() => {
  vi.stubEnv("BACKCAST_BASE_URL", PUBLIC);
  vi.stubEnv("BACKCAST_AUTH_SECRET", SECRET);
  signedIn = null;
});
afterEach(() => vi.unstubAllEnvs());

const location = (res: Response) => res.headers.get("location");

describe("the connect routes behind a server bound to 0.0.0.0", () => {
  it("send someone signed out to sign-in on the public address", async () => {
    const start = await import("../app/api/connect/start/[provider]/route.ts");
    const res = await start.GET(
      new NextRequest(`${BOUND}/api/connect/start/ga4?slug=acme&brandId=${BRAND}`),
      { params: Promise.resolve({ provider: "ga4" }) },
    );
    expect(location(res)).toBe(`${PUBLIC}/sign-in`);

    const callback = await import("../app/api/connect/callback/[family]/route.ts");
    const back = await callback.GET(new NextRequest(`${BOUND}/api/connect/callback/google`), {
      params: Promise.resolve({ family: "google" }),
    });
    expect(location(back)).toBe(`${PUBLIC}/sign-in`);
  });

  it("have no platform called by a word every object has", async () => {
    const start = await import("../app/api/connect/start/[provider]/route.ts");
    for (const provider of ["constructor", "toString", "__proto__", "made-up"]) {
      const res = await start.GET(
        new NextRequest(`${BOUND}/api/connect/start/${provider}?slug=acme&brandId=${BRAND}`),
        { params: Promise.resolve({ provider }) },
      );
      expect(res.status, provider).toBe(404);
    }
  });

  it("send the person back to the brand's connections on the public address", async () => {
    const { newNonce, signState } = await import("../lib/oauth.ts");
    const { oauthCookie } = await import("../lib/oauth-server.ts");
    const callback = await import("../app/api/connect/callback/[family]/route.ts");
    signedIn = session;
    const nonce = newNonce();
    const state = signState(
      {
        provider: "ga4",
        workspaceSlug: "acme",
        brandId: BRAND,
        userId: session.user.id,
        sessionId: session.session.id,
        nonce,
        expires: Math.floor(Date.now() / 1000) + 600,
      },
      SECRET,
    );
    const request = new NextRequest(
      `${BOUND}/api/connect/callback/google?error=access_denied&state=${state}`,
      { headers: { cookie: `${oauthCookie(nonce)}=${nonce}` } },
    );
    const res = await callback.GET(request, { params: Promise.resolve({ family: "google" }) });
    expect(location(res)).toBe(
      `${PUBLIC}/w/acme/b/${BRAND}/connections/new?provider=ga4&oauth=denied`,
    );
  });

  it("say an app lacks its LinkedIn product when LinkedIn refuses the scopes (ADR 0052)", async () => {
    const { newNonce, signState } = await import("../lib/oauth.ts");
    const { oauthCookie } = await import("../lib/oauth-server.ts");
    const { OAUTH_OUTCOMES } = await import("../lib/oauth-copy.ts");
    const callback = await import("../app/api/connect/callback/[family]/route.ts");
    signedIn = session;
    const nonce = newNonce();
    const state = signState(
      {
        provider: "linkedin-pages",
        workspaceSlug: "acme",
        brandId: BRAND,
        userId: session.user.id,
        sessionId: session.session.id,
        nonce,
        expires: Math.floor(Date.now() / 1000) + 600,
      },
      SECRET,
    );
    const request = new NextRequest(
      `${BOUND}/api/connect/callback/linkedin?error=unauthorized_scope_error&error_description=Scope+%22r_organization_social%22+is+not+authorized+for+your+application&state=${state}`,
      { headers: { cookie: `${oauthCookie(nonce)}=${nonce}` } },
    );
    const res = await callback.GET(request, { params: Promise.resolve({ family: "linkedin" }) });
    expect(location(res)).toBe(
      `${PUBLIC}/w/acme/b/${BRAND}/connections/new?provider=linkedin-pages&oauth=product`,
    );
    // Fixed words, never LinkedIn's description.
    expect(OAUTH_OUTCOMES.product).toMatch(/doesn't have the platform product/);
  });
});

describe("a platform's sign-in started on a custom domain (ADR 0063)", () => {
  const HOST = "reports.agency.example";
  const at = { host: HOST, origin: `https://${HOST}`, workspaceId: "a", slug: "acme" };
  const callback = async (slug: string, from: string | undefined) => {
    const { newNonce, signState } = await import("../lib/oauth.ts");
    const { oauthCookie } = await import("../lib/oauth-server.ts");
    const route = await import("../app/api/connect/callback/[family]/route.ts");
    signedIn = session;
    const nonce = newNonce();
    const state = signState(
      {
        provider: "ga4",
        workspaceSlug: slug,
        brandId: BRAND,
        userId: session.user.id,
        sessionId: session.session.id,
        nonce,
        expires: Math.floor(Date.now() / 1000) + 600,
        ...(from ? { from } : {}),
      },
      SECRET,
    );
    const res = await route.GET(
      new NextRequest(`${BOUND}/api/connect/callback/google?state=${state}&error=access_denied`, {
        headers: { cookie: `${oauthCookie(nonce)}=${nonce}` },
      }),
      { params: Promise.resolve({ family: "google" }) },
    );
    return URL.parse(location(res) ?? "");
  };
  beforeEach(() =>
    setCustomHosts({ match: async (h) => (h === HOST ? at : null), originFor: async () => null }),
  );
  afterEach(() => setCustomHosts(undefined));

  it("goes back to that domain", async () => {
    const back = await callback("acme", HOST);
    expect(back?.origin).toBe(`https://${HOST}`);
    expect(back?.pathname).toBe(`/w/acme/b/${BRAND}/connections/new`);
  });

  it("goes to the usual address for a domain that isn't this workspace's, or can't be told", async () => {
    expect((await callback("beta", HOST))?.origin).toBe(PUBLIC);
    expect((await callback("acme", "evil.example"))?.origin).toBe(PUBLIC);
    expect((await callback("acme", undefined))?.origin).toBe(PUBLIC);
    setCustomHosts({ match: () => Promise.reject(new Error("down")), originFor: async () => null });
    expect((await callback("acme", HOST))?.origin).toBe(PUBLIC);
  });
});
