// proxy.ts, with workspace subdomains off (as every install is unless it sets them) and on.
import { NextRequest, type NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCustomHosts, type CustomHost } from "../lib/custom-host.ts";
import { proxy as run } from "../proxy.ts";

/** With no custom domains, it answers at once. */
const proxy = (r: NextRequest) => run(r) as NextResponse;

const SESSION = "better-auth.session_token=abc.def";
// With workspace subdomains the session cookie has a name of its own.
const SHARED_SESSION = "backcast-shared.session_token=abc.def";

function request(url: string, { session = false, method = "GET" } = {}) {
  const headers = new Headers({ host: new URL(url).host });
  if (session)
    headers.set("cookie", process.env.BACKCAST_WORKSPACE_DOMAIN ? SHARED_SESSION : SESSION);
  return new NextRequest(url, { headers, method });
}

const location = (res: Response) => res.headers.get("location");
const rewrite = (res: Response) => res.headers.get("x-middleware-rewrite");
const passed = (res: Response) => res.headers.get("x-middleware-next") === "1";
const forwardedPath = (res: Response) => res.headers.get("x-middleware-request-x-backcast-path");

afterEach(() => {
  vi.unstubAllEnvs();
  setCustomHosts(undefined);
});

describe("without workspace subdomains", () => {
  const BASE = "http://localhost:3000";

  it("passes the open pages and APIs straight on", () => {
    for (const path of [
      "/sign-in",
      "/sign-up",
      "/invite/abc",
      "/r/abc_def",
      "/api/auth/x",
      "/v1/query",
      "/mcp",
    ]) {
      const res = proxy(request(`${BASE}${path}`));
      expect(passed(res), path).toBe(true);
      expect(forwardedPath(res), path).toBeNull();
    }
  });

  it("keeps the sign-up page's UTM parameters in a short-lived cookie, first touch only", () => {
    const res = proxy(
      request(`${BASE}/sign-up?utm_source=x&utm_medium=&utm_term=t&next=%2Finvite%2Fabc`),
    );
    expect(passed(res)).toBe(true);
    const set = res.headers.getSetCookie();
    expect(set).toHaveLength(1);
    const cookie = set[0] ?? "";
    expect(cookie).toMatch(/^backcast_signup_source=utm_source(%3D|=)x;/);
    expect(cookie).toMatch(/Max-Age=3600/i);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\//i);
    expect(cookie).not.toMatch(/Secure/i);

    // Without UTMs, or with a cookie already set, nothing is set.
    expect(proxy(request(`${BASE}/sign-up`)).headers.getSetCookie()).toEqual([]);
    expect(proxy(request(`${BASE}/sign-up?utm_source=%20`)).headers.getSetCookie()).toEqual([]);
    const again = new NextRequest(`${BASE}/sign-up?utm_source=later`, {
      headers: { host: "localhost:3000", cookie: "backcast_signup_source=utm_source%3Dfirst" },
    });
    expect(proxy(again).headers.getSetCookie()).toEqual([]);
    // Not on the form's own post, which goes to the same URL.
    expect(
      proxy(request(`${BASE}/sign-up?utm_source=x`, { method: "POST" })).headers.getSetCookie(),
    ).toEqual([]);
    // Only the sign-up page sets it.
    expect(proxy(request(`${BASE}/sign-in?utm_source=x`)).headers.getSetCookie()).toEqual([]);
  });

  it("marks the sign-up source cookie Secure when the app's address is https", () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://backcast.example.com");
    const res = proxy(request(`${BASE}/sign-up?utm_campaign=spring`));
    expect(res.headers.getSetCookie()[0]).toMatch(/; Secure/i);
  });

  it("serves a share link's page signed out, uncached, unindexed and without a referrer", () => {
    const res = proxy(request(`${BASE}/r/abc_def?month=2026-10`));
    expect(passed(res)).toBe(true);
    expect(location(res)).toBeNull();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("limits each address to 60 share link pages a minute", () => {
    vi.stubEnv("BACKCAST_TRUSTED_PROXY_HOPS", "1");
    const from = (address: string) => {
      const r = request(`${BASE}/r/abc_def`);
      r.headers.set("x-forwarded-for", address);
      return proxy(r);
    };
    for (let i = 0; i < 60; i++) expect(from("203.0.113.7").status).not.toBe(429);
    const limited = from("203.0.113.7");
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(limited.headers.get("cache-control")).toBe("private, no-store");
    // Another address isn't held up.
    expect(from("203.0.113.8").status).not.toBe(429);
  });

  it("leaves a logo its own stricter policy, a host frame's too", () => {
    for (const path of ["/r/abc_def/logo", "/r/abc_def/frame-logo"]) {
      const res = proxy(request(`${BASE}${path}`));
      expect(passed(res), path).toBe(true);
      expect(res.headers.has("content-security-policy"), path).toBe(false);
    }
    expect(proxy(request(`${BASE}/r/abc_def`)).headers.get("content-security-policy")).toContain(
      "img-src 'self' data: blob:;",
    );
  });

  it("without a trusted proxy, limits each link rather than everyone together", () => {
    const open = (id: string) => proxy(request(`${BASE}/r/${id}_${"s".repeat(43)}`));
    for (let i = 0; i < 60; i++) expect(open("aaaaaaaaaaaaaaaa").status).not.toBe(429);
    expect(open("aaaaaaaaaaaaaaaa").status).toBe(429);
    expect(open("bbbbbbbbbbbbbbbb").status).not.toBe(429);
  });

  it("sends someone signed out to sign-in, and back after", () => {
    const res = proxy(request(`${BASE}/w/acme/b/1?x=1`));
    expect(location(res)).toBe(`${BASE}/sign-in?next=%2Fw%2Facme%2Fb%2F1%3Fx%3D1`);
    // Not open: /v1 without a slash, /api without one.
    expect(location(proxy(request(`${BASE}/v1`)))).toBe(`${BASE}/sign-in?next=%2Fv1`);
  });

  it("sends sign-in to the public address, not the one the server binds (#185)", () => {
    vi.stubEnv("BACKCAST_BASE_URL", BASE);
    const res = proxy(request("http://0.0.0.0:3000/w/acme/b/1/connections/new/x"));
    expect(location(res)).toBe(`${BASE}/sign-in?next=%2Fw%2Facme%2Fb%2F1%2Fconnections%2Fnew%2Fx`);
  });

  it("lets a session through on the same path, saying what was asked for", () => {
    const res = proxy(request(`${BASE}/w/acme/b/1`, { session: true }));
    expect(passed(res)).toBe(true);
    expect(rewrite(res)).toBeNull();
    expect(forwardedPath(res)).toBe("/w/acme/b/1");
  });

  it("serves a session's link pages signed out, uncached, unindexed and with no referrer to other sites", () => {
    for (const path of ["/operate-as/abc", "/operate-as/abc/start", "/operate-as/ended"]) {
      const res = proxy(
        request(`${BASE}${path}`, { method: path.endsWith("start") ? "POST" : "GET" }),
      );
      expect(passed(res), path).toBe(true);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
    }
  });

  it("lets an operate-as session's cookie through, as signed in", () => {
    const res = proxy(
      new NextRequest(`${BASE}/w/acme`, {
        headers: new Headers({ host: "localhost:3000", cookie: "backcast-operate-as=x" }),
      }),
    );
    expect(passed(res)).toBe(true);
  });

  it("ignores the Host header's subdomain", () => {
    const res = proxy(request("http://acme.example.com/w/acme", { session: true }));
    expect(passed(res)).toBe(true);
  });

  it("sends a policy with a fresh nonce on every answer, and passes it to the page", () => {
    const nonceOf = (policy: string | null) => /'nonce-([^']+)'/.exec(policy ?? "")?.[1];
    const answers = [
      proxy(request(`${BASE}/sign-in`)),
      proxy(request(`${BASE}/sign-up?utm_source=x`)),
      proxy(request(`${BASE}/r/abc_def`)),
      proxy(request(`${BASE}/operate-as/abc`)),
      proxy(request(`${BASE}/w/acme/b/1`, { session: true })),
      // Redirects too.
      proxy(request(`${BASE}/w/acme/b/1`)),
    ];
    const nonces = new Set<string>();
    for (const res of answers) {
      const policy = res.headers.get("content-security-policy");
      expect(policy).toContain("frame-ancestors 'none'");
      const nonce = nonceOf(policy);
      expect(nonce).toBeTruthy();
      nonces.add(nonce ?? "");
      if (passed(res)) {
        // Next reads the nonce from the request's policy; the root layout from x-nonce.
        expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
        expect(res.headers.get("x-middleware-request-x-nonce")).toBe(nonce);
      }
    }
    expect(nonces.size).toBe(answers.length);
    // Over plain http, nothing to upgrade to.
    expect(answers[0]?.headers.get("content-security-policy")).not.toContain("upgrade-insecure");
  });

  it("leaves a brand logo's own, stricter policy in place", () => {
    const sha = "a".repeat(64);
    for (const path of ["/r/abc_def/logo", `/w/acme/b/1/logo/${sha}`]) {
      const res = proxy(request(`${BASE}${path}`, { session: true }));
      expect(res.headers.get("content-security-policy"), path).toBeNull();
    }
  });

  it("asks the browser to upgrade loads when the app's address is https", () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://backcast.example.com");
    const res = proxy(request(`${BASE}/sign-in`));
    expect(res.headers.get("content-security-policy")).toContain("upgrade-insecure-requests");
  });
});

describe("an unsubscribe link (ADR 0059)", () => {
  const token = `aaaaaaaaaaaaaaaa_${"s".repeat(43)}`;

  it("opens signed out, private, on the shared host only", () => {
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    for (const path of [`/unsubscribe/${token}`, `/api/unsubscribe/${token}`]) {
      const res = proxy(request(`https://app.example.com${path}`));
      expect(passed(res), path).toBe(true);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(location(proxy(request(`https://acme.example.com${path}`)))).toBe(
        `https://app.example.com${path}`,
      );
    }
  });

  it("is held to its own allowance per link, apart from share links", () => {
    const open = (path: string) => proxy(request(`http://localhost:3000${path}`)).status;
    const id = "cccccccccccccccc";
    for (let i = 0; i < 60; i++) open(`/api/unsubscribe/${id}_x`);
    expect(open(`/api/unsubscribe/${id}_x`)).toBe(429);
    expect(open(`/unsubscribe/dddddddddddddddd_x`)).not.toBe(429);
    expect(open(`/r/${id}_x`)).not.toBe(429);
  });
});

describe("a share page printed from inside the host's network (ADR 0059)", () => {
  const upgrades = (url: string, headers: Record<string, string> = {}) => {
    const r = request(url);
    for (const [k, v] of Object.entries(headers)) r.headers.set(k, v);
    const res = proxy(r);
    return res.headers.get("content-security-policy")?.includes("upgrade-insecure-requests");
  };

  for (const mode of ["one host", "workspace subdomains"]) {
    it(`loads over plain http there, and nowhere else, with ${mode}`, () => {
      vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
      if (mode !== "one host") vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
      const inside = "http://web:3000";
      const page = proxy(request(`${inside}/r/abc_def?print=1`));
      expect(passed(page)).toBe(true);
      expect(page.headers.get("cache-control")).toBe("private, no-store");
      expect(upgrades(`${inside}/r/abc_def?print=1`)).toBe(false);
      // The rest of the policy stands.
      expect(page.headers.get("content-security-policy")).toContain("'strict-dynamic'");
      expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");

      // Not without print=1, not for any other page there, and not at the public address,
      // whatever a forwarded header says.
      expect(upgrades(`${inside}/r/abc_def`)).toBe(true);
      expect(upgrades(`${inside}/r/abc_def?print=2`)).toBe(true);
      expect(upgrades(`${inside}/sign-in?print=1`)).toBe(true);
      expect(upgrades("https://app.example.com/r/abc_def?print=1")).toBe(true);
      expect(
        upgrades("https://app.example.com/r/abc_def?print=1", { "x-forwarded-host": "web:3000" }),
      ).toBe(true);
      // The rest of the app there still asks for a sign-in, at the public address.
      expect(location(proxy(request(`${inside}/workspaces`)))).toMatch(
        /^https:\/\/app\.example\.com\/sign-in/,
      );
    });
  }
});

describe("with workspace subdomains", () => {
  const SHARED = "http://app.backcast.test:3461";
  const ACME = "http://acme.backcast.test:3461";
  const on = () => {
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "backcast.test");
    vi.stubEnv("BACKCAST_BASE_URL", SHARED);
  };

  it("serves a workspace's host from its /w/<slug> routes", () => {
    on();
    const home = proxy(request(`${ACME}/`, { session: true }));
    expect(rewrite(home)).toBe(`${ACME}/w/acme`);
    const page = proxy(request(`${ACME}/b/1/report?period=last-month`, { session: true }));
    expect(rewrite(page)).toBe(`${ACME}/w/acme/b/1/report?period=last-month`);
    expect(forwardedPath(page)).toBe(`${ACME}/b/1/report?period=last-month`);
  });

  it("ignores a session cookie from before the setting, rather than loop on it", () => {
    on();
    // A host-only cookie under Better Auth's own name: signed out here, so to sign-in, where it
    // counts for nothing either, rather than back and forth.
    const home = proxy(
      new NextRequest(`${ACME}/`, {
        headers: new Headers({ host: "acme.backcast.test:3461", cookie: SESSION }),
      }),
    );
    expect(location(home)).toMatch(/^http:\/\/app\.backcast\.test:3461\/sign-in\?next=/);
  });

  it("serves a session's link on the workspace's own host, without moving or rewriting it", () => {
    on();
    const res = proxy(request(`${ACME}/operate-as/abc`));
    expect(passed(res)).toBe(true);
    expect(rewrite(res)).toBeNull();
    expect(location(res)).toBeNull();
  });

  it("keeps the query when it serves a workspace's root", () => {
    on();
    const res = proxy(request(`${ACME}/?range=30d`, { session: true }));
    const to = new URL(rewrite(res) ?? "");
    expect(to.pathname + to.search).toBe("/w/acme?range=30d");
  });

  it("sends someone signed out to sign-in on the shared host", () => {
    on();
    const res = proxy(request(`${ACME}/b/1`));
    expect(new URL(location(res) ?? "").origin).toBe(SHARED);
    expect(new URL(location(res) ?? "").pathname).toBe("/sign-in");
    // And back to the page asked for, on the workspace's host, after.
    expect(new URL(location(res) ?? "").searchParams.get("next")).toBe(`${ACME}/b/1`);
  });

  it("lets a signed-out server action through, for its own check to answer", () => {
    on();
    const res = proxy(request(`${ACME}/b/1/settings`, { method: "POST" }));
    expect(rewrite(res)).toBe(`${ACME}/w/acme/b/1/settings`);
    expect(location(res)).toBeNull();
  });

  it("answers the same for a slug that may not be a workspace", () => {
    on();
    const res = proxy(request("http://nobody-here.backcast.test:3461/"));
    expect(new URL(location(res) ?? "").origin).toBe(SHARED);
  });

  it("sends sign-in, invitations, the APIs and the workspace list to the shared host", () => {
    on();
    for (const path of [
      "/sign-in?next=%2F",
      "/sign-up",
      "/invite/abc",
      "/r/abc_def",
      "/api/auth/get-session",
      "/api/signed-in",
      "/api/connect/start/ga4?slug=acme",
      "/v1/query",
      "/mcp",
      "/workspaces/new",
    ]) {
      const res = proxy(request(`${ACME}${path}`, { session: true, method: "POST" }));
      expect(res.status, path).toBe(307);
      expect(location(res), path).toBe(`${SHARED}${path}`);
    }
  });

  it("answers the assistant on the workspace's own host, where its pages call it", () => {
    on();
    for (const path of ["/api/assistant", "/api/assistant/conversations?brand=1"]) {
      expect(passed(proxy(request(`${ACME}${path}`, { session: true, method: "POST" })))).toBe(
        true,
      );
    }
    // Only the assistant's: another API's name that starts the same isn't it.
    expect(proxy(request(`${ACME}/api/assistants`, { session: true })).status).toBe(307);
  });

  it("drops /w/<slug> on its own host, and moves another workspace's to its host", () => {
    on();
    const own = proxy(request(`${ACME}/w/acme/b/1?x=1`, { session: true }));
    expect(own.status).toBe(308);
    expect(location(own)).toBe(`${ACME}/b/1?x=1`);
    const other = proxy(request(`${ACME}/w/beta/b/2`, { session: true }));
    expect(location(other)).toBe("http://beta.backcast.test:3461/b/2");
    const shared = proxy(request(`${SHARED}/w/acme`, { session: true }));
    expect(location(shared)).toBe(`${ACME}/`);
  });

  it("gives a plain 404 for a host no workspace could have", () => {
    on();
    for (const host of ["a.b.backcast.test:3461", "x_y.backcast.test:3461"]) {
      for (const path of ["/", "/operate-as/abc"]) {
        const res = proxy(request(`http://${host}${path}`, { session: true }));
        expect(res.status, `${host}${path}`).toBe(404);
        expect(res.headers.get("content-type")).toMatch(/text\/plain/);
      }
    }
    const bad = proxy(request(`${SHARED}/w/Not_A_Slug/x`, { session: true }));
    expect(bad.status).toBe(404);
  });

  it("keeps the shared host's own pages where they are", () => {
    on();
    expect(passed(proxy(request(`${SHARED}/sign-in`)))).toBe(true);
    expect(passed(proxy(request(`${SHARED}/api/auth/get-session`)))).toBe(true);
    const picker = proxy(request(`${SHARED}/?all`, { session: true }));
    expect(passed(picker)).toBe(true);
    expect(rewrite(picker)).toBeNull();
  });
});

describe("on a custom domain", () => {
  const HOST = "reports.agency.example";
  const ORIGIN = `https://${HOST}`;
  const APP = "https://app.example.com";
  const at: CustomHost = { host: HOST, origin: ORIGIN, workspaceId: "a", slug: "acme" };
  const COOKIE = "__Host-backcast-workspace=x";
  const START = /^https:\/\/app\.example\.com\/auth\/start\?host=reports\.agency\.example&state=/;
  const visit = async (
    path: string,
    { cookie = "", method = "GET", host = HOST, headers = {} } = {},
  ) =>
    run(
      new NextRequest(`https://${host}${path}`, {
        method,
        headers: { host, ...(cookie ? { cookie } : {}), ...headers },
      }),
    );

  function subdomains() {
    vi.stubEnv("BACKCAST_BASE_URL", APP);
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    setCustomHosts({ match: async (h) => (h === HOST ? at : null), originFor: async () => null });
  }
  function oneHost() {
    subdomains();
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "");
  }

  it("serves the workspace's pages to its own session, as on the workspace's host", async () => {
    subdomains();
    const page = await visit("/b/1?x=1", { cookie: COOKIE });
    expect(rewrite(page)).toBe(`${ORIGIN}/w/acme/b/1?x=1`);
    expect(forwardedPath(page)).toBe("/b/1?x=1");
    expect(rewrite(await visit("/", { cookie: COOKIE }))).toBe(`${ORIGIN}/w/acme`);
    expect(location(await visit("/w/acme/b/1?x=1", { cookie: COOKIE }))).toBe(`${ORIGIN}/b/1?x=1`);
    // An action has no redirect to follow: it goes to the page, which checks for itself.
    expect(rewrite(await visit("/b/1", { method: "POST" }))).toBe(`${ORIGIN}/w/acme/b/1`);
  });

  it("keeps the install's addresses where workspaces have no host of their own", async () => {
    oneHost();
    expect(location(await visit("/", { cookie: COOKIE }))).toBe(`${ORIGIN}/w/acme`);
    expect(location(await visit("/b/1?x=1", { cookie: COOKIE }))).toBe(`${ORIGIN}/w/acme/b/1?x=1`);
    const page = await visit("/w/acme/b/1", { cookie: COOKIE });
    expect(passed(page)).toBe(true);
    expect(forwardedPath(page)).toBe("/w/acme/b/1");
  });

  it("knows no other workspace, and no staff session", async () => {
    for (const mode of [subdomains, oneHost]) {
      mode();
      for (const path of [
        "/w/beta",
        "/w/beta/b/1",
        "/w/ACME",
        "/w/%61cme",
        "/operate-as/abc",
        "/operate-as/abc/start",
      ]) {
        expect((await visit(path, { cookie: COOKIE })).status, path).toBe(404);
        expect((await visit(path, { method: "POST" })).status, path).toBe(404);
      }
    }
  });

  it("answers unsubscribe links itself, and a page laid out to print", async () => {
    for (const mode of [subdomains, oneHost]) {
      mode();
      const token = `aaaaaaaaaaaaaaaa_${"s".repeat(43)}`;
      for (const path of [`/unsubscribe/${token}`, `/api/unsubscribe/${token}`]) {
        for (const method of ["GET", "POST"]) {
          const res = await visit(path, { method });
          expect(passed(res), path).toBe(true);
          expect(res.headers.get("cache-control"), path).toBe("private, no-store");
          expect(res.headers.get("referrer-policy"), path).toBe("no-referrer");
        }
      }
      // Other addresses that only start the same way are the workspace's own, behind its session.
      expect(passed(await visit("/unsubscribed"))).toBe(false);
      // A custom domain is public, so printing there still asks for https.
      const paper = await visit("/r/abc_def?print=1");
      expect(passed(paper)).toBe(true);
      expect(paper.headers.get("content-security-policy")).toContain("upgrade-insecure-requests");
    }
  });

  it("looks at no cookie but its own", async () => {
    subdomains();
    for (const cookie of [
      "",
      "__Secure-backcast-shared.session_token=a.b",
      "__Secure-better-auth.session_token=a.b",
      "__Host-backcast-operate-as=x",
      // Over https, an unprefixed one could have been set by a sibling of the domain.
      "backcast-workspace=x",
    ]) {
      expect(location(await visit("/b/1", { cookie })), cookie).toMatch(START);
    }
  });

  it("leaves to sign in with a state only this browser holds, and a path to come back to", async () => {
    subdomains();
    for (const from of ["/b/1?x=1", "/sign-in?next=%2Fb%2F1%3Fx%3D1"]) {
      const res = await visit(from);
      const to = new URL(location(res) ?? "");
      expect(to.searchParams.get("next"), from).toBe("/b/1?x=1");
      const [cookie = "", ...more] = res.headers.getSetCookie();
      expect(more).toEqual([]);
      expect(cookie).toMatch(/^__Host-backcast-handoff=[A-Za-z0-9_-]{43}; Path=\/;/);
      for (const part of [/; HttpOnly/i, /; Secure/i, /; SameSite=lax/i, /; Max-Age=600/]) {
        expect(cookie).toMatch(part);
      }
      expect(cookie).not.toMatch(/domain/i);
      const state = /=([^;]+)/.exec(cookie)?.[1] ?? "";
      expect(to.href).not.toContain(state);
      expect(to.searchParams.get("state")).toMatch(/^[0-9a-f]{64}$/);
      // Another tab asks with the same one.
      const again = await visit("/b/2", { cookie: `__Host-backcast-handoff=${state}` });
      expect(new URL(location(again) ?? "").searchParams.get("state")).toBe(
        to.searchParams.get("state"),
      );
    }
    // Signed in or not, /sign-in never shows a form here, or goes anywhere it's told to.
    const res = await visit("/sign-in?next=https%3A%2F%2Fevil.example", { cookie: COOKIE });
    expect(location(res)).toMatch(START);
    expect(new URL(location(res) ?? "").searchParams.get("next")).toBe("/");
  });

  it("serves the way back in, uncached and naming itself to no other site", async () => {
    subdomains();
    for (const [path, method] of [
      ["/auth/handoff", "GET"],
      ["/auth/handoff/finish", "POST"],
    ] as const) {
      const res = await visit(path, { method });
      expect(passed(res), path).toBe(true);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      expect(res.headers.get("referrer-policy")).toBe("same-origin");
    }
  });

  it("serves share links and the assistant, and sends the rest of the shared host's there", async () => {
    subdomains();
    const link = await visit("/r/abc_def");
    expect(passed(link)).toBe(true);
    expect(link.headers.get("cache-control")).toBe("private, no-store");
    expect(link.headers.get("referrer-policy")).toBe("no-referrer");
    expect(passed(await visit("/api/assistant", { method: "POST" }))).toBe(true);
    expect(passed(await visit("/api/assistant/conversations?slug=acme"))).toBe(true);
    for (const path of [
      "/sign-up",
      "/invite/abc",
      "/workspaces/new",
      "/v1/query",
      "/mcp",
      "/api/auth/get-session",
      "/api/signed-in",
      "/api/shopify/webhooks/a/b",
      "/api/connect/callback/google?code=x",
    ]) {
      const res = await visit(path, { cookie: COOKIE, method: "POST" });
      expect(res.status, path).toBe(307);
      expect(location(res), path).toBe(`${APP}${path}`);
    }
  });

  it("says where connecting a platform started, whatever the address claimed", async () => {
    subdomains();
    expect(location(await visit("/api/connect/start/ga4?slug=acme&from=evil.example&from=x"))).toBe(
      `${APP}/api/connect/start/ga4?slug=acme&from=${HOST}`,
    );
  });

  it("lets its forms post to the shared host, and nowhere new otherwise", async () => {
    subdomains();
    const there = (await visit("/r/abc_def")).headers.get("content-security-policy") ?? "";
    const usual = (await visit("/r/x", { host: "app.example.com" })).headers.get(
      "content-security-policy",
    );
    const plain = (policy: string | null) => policy?.replace(/'nonce-[^']+'/, "");
    expect(plain(there)).toBe(plain(usual));
    oneHost();
    expect((await visit("/r/abc_def")).headers.get("content-security-policy")).toContain(
      `form-action 'self' ${APP} `,
    );
  });

  it("goes by the Host header alone", async () => {
    subdomains();
    const res = await visit("/w/acme", {
      host: "unknown.example",
      cookie: COOKIE,
      headers: { "x-forwarded-host": HOST, forwarded: `host=${HOST}` },
    });
    // As on any host the install doesn't know.
    expect(location(res)).toBe("https://acme.example.com/");
  });

  it("leaves a host that doesn't match as it was", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", APP);
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    const paths = ["/", "/r/abc_def", "/sign-in", "/w/acme/b/1", "/v1/query", "/operate-as/x"];
    const seen = async () => {
      const all = [];
      for (const path of paths) {
        for (const host of ["unknown.example", "app.example.com", "acme.example.com", "10.0.0.1"]) {
          const res = await visit(path, { host });
          const headers = [...res.headers].map(([k, v]) => [
            k,
            v.replace(/nonce-[^']+/, "").replace(/^[A-Za-z0-9+/]{22}==$/, ""),
          ]);
          all.push([path, host, res.status, headers]);
        }
      }
      return all;
    };
    const before = await seen();
    setCustomHosts({ match: async (h) => (h === HOST ? at : null), originFor: async () => null });
    expect(await seen()).toEqual(before);
  });

  it("refuses a request when whose domain it is can't be told, but for the health check", async () => {
    subdomains();
    setCustomHosts({
      match: () => Promise.reject(new Error("secret detail")),
      originFor: async () => null,
    });
    for (const path of ["/", "/sign-in", "/r/abc_def", "/w/acme"]) {
      const res = await visit(path, { cookie: COOKIE });
      expect(res.status, path).toBe(503);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).not.toContain("secret");
    }
    expect(passed(await visit("/api/health"))).toBe(true);
  });
});

describe("a request line that names a host of its own", () => {
  const at = (url: string, host: string, method = "GET") =>
    proxy(
      new NextRequest(url, {
        method,
        headers: { host, cookie: "backcast-workspace=x; backcast-shared.session_token=x.y" },
      }),
    );
  function server(origin: string) {
    vi.stubEnv("__NEXT_PRIVATE_ORIGIN", origin);
    vi.stubEnv("BACKCAST_BASE_URL", "http://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
  }

  it("is refused when that isn't the Host header's, and never fetched from", () => {
    server("http://localhost:3000");
    for (const url of [
      "http://169.254.169.254/latest",
      "http://app.example.com/w/x",
      "http://beta.example.com/",
      "https://evil.example/r/abc",
    ]) {
      for (const method of ["GET", "POST"]) {
        const res = at(url, "acme.example.com", method);
        expect(res.status, url).toBe(421);
        expect(rewrite(res)).toBeNull();
        expect(location(res)).toBeNull();
      }
    }
  });

  it("changes nothing for a request as every browser sends it, however the server is bound", () => {
    for (const [origin, url] of [
      ["http://localhost:3000", "http://localhost:3000/health"],
      ["http://0.0.0.0:3000", "http://localhost:3000/health"],
      ["http://10.0.0.7:3000", "http://10.0.0.7:3000/health"],
      ["http://[::]:3000", "http://[::1]:3000/health"],
      // And where Next says nothing of its own address, there's nothing to go by.
      ["", "http://web-7f9c:3000/health"],
    ] as const) {
      server(origin);
      const res = at(url, "acme.example.com");
      // Next writes every loopback address as localhost.
      const own = url.replace("[::1]", "localhost");
      expect(rewrite(res), url).toBe(own.replace("/health", "/w/acme/health"));
    }
    server("http://localhost:3000");
    expect(at("http://acme.example.com/health", "acme.example.com").status).toBe(200);
  });
});

describe("an action Next posts again to this server's own address", () => {
  const HOST = "reports.agency.example";
  const MARK = "x-backcast-on-shared";
  const post = (url: string, headers: Record<string, string> = {}) =>
    new NextRequest(url, {
      headers: new Headers({ host: new URL(url).host, "next-action": "abc", ...headers }),
      method: "POST",
    });
  /** The mark the page's own handler sees, and so what Next copies. */
  const marked = async (r: NextRequest) =>
    (await run(r)).headers.get(`x-middleware-request-${MARK}`);
  /** What comes of it when Next posts it again, with the mark it had. */
  const again = async (mark: string | null, url = "http://localhost:3000/reset-password") =>
    (await run(post(url, { "x-action-forwarded": "1", ...(mark ? { [MARK]: mark } : {}) }))).status;

  it("is refused when it came in on a custom domain or a workspace's host", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    const at: CustomHost = {
      host: HOST,
      origin: `https://${HOST}`,
      workspaceId: "11111111-1111-4111-8111-111111111111",
      slug: "acme",
    };
    setCustomHosts({
      match: async (host: string | null) => (host === HOST ? at : null),
    } as never);
    const shared = (await marked(post("https://app.example.com/forgot-password"))) ?? "";
    expect(shared).toMatch(/^[A-Za-z0-9+/=]{24}$/);
    for (const url of [`https://${HOST}/`, "https://acme.example.com/"]) {
      const mark = await marked(post(url, { [MARK]: "made up" }));
      expect(mark).toBeNull();
      expect(await again(mark)).toBe(421);
    }
    expect(await again(shared)).toBe(200);
  });

  it("goes on when it came in on the shared host, as on any install", async () => {
    const mark = await marked(post("http://localhost:3000/forgot-password"));
    expect(await again(mark)).toBe(200);
  });

  it("is refused with no mark, or one a client made up: the proxy never saw where it came in", async () => {
    // As from a path the matcher leaves out, /geo/x say, on somebody's custom domain.
    for (const mark of [null, "shared", "1"]) {
      expect(await again(mark)).toBe(421);
      expect(await again(mark, "http://localhost:3000/w/acme")).toBe(421);
    }
  });
});
