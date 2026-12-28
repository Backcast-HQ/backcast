// proxy.ts, with workspace subdomains off (as every install is unless it sets them) and on.
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../proxy.ts";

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

afterEach(() => vi.unstubAllEnvs());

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
