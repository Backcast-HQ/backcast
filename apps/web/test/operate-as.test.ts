// Operate as (ADR 0030), with no host: a test plugin starts a session through the core's
// `sessions` service, the link opens it once, and then the request runs as the member in one
// workspace, with every change refused in read-only mode and the never-allowed ones refused even
// with write. The database is an in-memory stand-in for the store (packages/db tests the real one
// against Postgres, races and expiry included); requests, cookies and Better Auth are faked.
import type * as Db from "@backcast/db";
import type { ActiveOperateAs, OperateAsRecord, OperateAsRequest } from "@backcast/db";
import { definePlugin, type BackcastPlugin, type OperateAsEvent } from "@backcast/plugin-api";
import { beforeEach, describe, expect, it, vi } from "vitest";

const registered: BackcastPlugin[] = [];
const WS = { id: "11111111-1111-4111-8111-111111111111", slug: "acme" };
const OTHER = { id: "22222222-2222-4222-8222-222222222222", slug: "beta" };
const MEMBER = { id: "33333333-3333-4333-8333-333333333333", email: "mina@example.com" };
const STAFF_OWN = { id: "44444444-4444-4444-8444-444444444444", email: "own@example.com" };

/** The cookie jar and headers of the current fake request. */
let jar = new Map<string, string>();
let requestHeaders = new Headers();
/** The browser's own Better Auth session, if any: the staff member's own account, say. */
let ownSession: { user: { id: string; email: string; name: string } } | null = null;

interface Row extends OperateAsRecord {
  startedBy: string;
  workspaceSlug: string;
  link: string;
  linkExpiresAt: Date;
  linkUsed: boolean;
  client: { ip?: string | null; userAgent?: string | null } | null;
  cookie: string | null;
  endReason: string | null;
  notified: boolean;
}
const rows: Row[] = [];
let clock = Date.parse("2026-12-11T12:00:00Z");
let nonMember = false;
/** What each withMember call and assistant question was told about the member being active. */
const activeFlags: { where: string; active: boolean | undefined }[] = [];

const toActive = (r: Row): ActiveOperateAs => ({
  sessionId: r.sessionId,
  workspaceId: r.workspaceId,
  workspaceSlug: r.workspaceSlug,
  user: { id: r.userId, email: MEMBER.email, name: "Mina Member" },
  staff: r.staff,
  write: r.write,
  expiresAt: r.expiresAt,
});
const running = (r: Row) => r.endedAt === null && r.expiresAt.getTime() > clock;
/** Ends a row as the store does: one past its expiry is recorded as expired, then. */
const endRow = (r: Row, reason: string) => {
  const expired = reason !== "hook_failed" && r.expiresAt.getTime() <= clock;
  r.endedAt = new Date(Math.min(clock, r.expiresAt.getTime()));
  r.endReason = expired ? "expired" : reason;
  return { ...r };
};
const store = {
  async redeem(
    link: string,
    cookie: string,
    slug?: string,
    client?: { ip?: string | null; userAgent?: string | null },
  ) {
    const r = rows.find((x) => x.link === link);
    if (!r || r.linkUsed || !running(r) || (slug && slug !== r.workspaceSlug)) return null;
    if (r.linkExpiresAt.getTime() <= clock) return null;
    r.linkUsed = true;
    r.cookie = cookie;
    r.client = client ?? null;
    return toActive(r);
  },
  async active(cookie: string) {
    const r = rows.find((x) => x.cookie === cookie);
    return r && running(r) ? toActive(r) : null;
  },
  async endByToken(cookie: string, reason: string) {
    const r = rows.find((x) => x.cookie === cookie && x.endedAt === null);
    return r ? endRow(r, reason) : null;
  },
  async end(id: string, reason: string, startedBy?: string) {
    const r = rows.find((x) => x.sessionId === id && x.endedAt === null);
    if (!r || (startedBy !== undefined && r.startedBy !== startedBy)) return null;
    return endRow(r, reason);
  },
  async claimEndNotice(id: string) {
    const r = rows.find((x) => x.sessionId === id && x.endedAt !== null && !x.notified);
    if (!r) return null;
    r.notified = true;
    return { ...r };
  },
};

vi.mock("server-only", () => ({}));
vi.mock("@backcast/plugins", () => ({ plugins: registered }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
    delete: (opts: { name: string } | string) =>
      jar.delete(typeof opts === "string" ? opts : opts.name),
  }),
  headers: async () => requestHeaders,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  notFound: () => {
    throw new Error("not-found");
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("../lib/auth.ts", () => ({
  getAuth: () => ({
    api: { getSession: async () => (ownSession ? { session: {}, ...ownSession } : null) },
  }),
}));
vi.mock("../lib/db.ts", () => ({
  getDb: () => ({
    tenant: {
      withWorkspace: async (_id: string, fn: (tx: unknown) => unknown) => fn({}),
    },
  }),
  getSystemDb: () => ({ operateAs: store }),
  getVault: () => ({}),
}));
vi.mock("../lib/assistant/ask.ts", () => ({
  ask: async (_deps: unknown, input: { active?: boolean }) => {
    activeFlags.push({ where: "assistant", active: input.active });
    return { ok: false, message: "not in this test" };
  },
}));
vi.mock("@backcast/db", async (importActual) => {
  const actual = await importActual<typeof Db>();
  return {
    ...actual,
    startOperateAs: async (_tx: unknown, startedBy: string, req: OperateAsRequest) => {
      const checked = actual.checkOperateAsRequest(req);
      if (nonMember || checked.workspaceId !== WS.id || checked.userId !== MEMBER.id) {
        throw new actual.OperateAsRefusedError("That person isn't a member of that workspace.");
      }
      const link = actual.newOperateAsToken();
      const row: Row = {
        sessionId: `55555555-5555-4555-8555-${String(rows.length).padStart(12, "0")}`,
        workspaceId: checked.workspaceId,
        workspaceSlug: WS.slug,
        userId: checked.userId,
        staff: checked.staff,
        reason: checked.reason,
        write: checked.write,
        startedAt: new Date(clock),
        expiresAt: new Date(clock + checked.ttlMinutes * 60_000),
        endedAt: null,
        startedBy,
        link,
        linkExpiresAt: new Date(clock + Math.min(120_000, checked.ttlMinutes * 60_000)),
        linkUsed: false,
        client: null,
        cookie: null,
        endReason: null,
        notified: false,
      };
      rows.push(row);
      return { ...row, linkToken: link };
    },
    // The real one writes memberships.last_active_at only when told the member is active (#213's
    // database tests); here it records what it was told and runs the read.
    withMember: async (
      _tenant: unknown,
      _userId: string,
      _workspaceId: string,
      fn: (tx: unknown, role: string) => unknown,
      opts?: { active?: boolean },
    ) => {
      activeFlags.push({ where: "page", active: opts?.active });
      return fn({}, "owner");
    },
    workspacesForUser: async (_tenant: unknown, userId: string) =>
      userId === MEMBER.id || userId === STAFF_OWN.id
        ? [
            { ...WS, name: "Acme", role: "owner" },
            { ...OTHER, name: "Beta", role: "owner" },
          ]
        : [],
  };
});

const COOKIE = "backcast-operate-as";
const BASE = "http://localhost:3000";
const events: OperateAsEvent[] = [];
let hook: (e: OperateAsEvent) => void | Promise<void> = (e) => void events.push(e);

/** The test plugin: supplies the staff identity and hears of each session. */
function testPlugin(withHook = true) {
  registered.push(
    definePlugin({
      name: "test-support",
      services: withHook ? { onOperateAs: (e) => hook(e) } : {},
    }),
  );
}

async function sessions() {
  const { operateAsServices } = await import("../lib/operate-as-service.ts");
  return operateAsServices("test-support");
}

const START: OperateAsRequest = {
  workspaceId: WS.id,
  userId: MEMBER.id,
  staff: { name: "Sam Support", email: "sam@support.example" },
  reason: "Ticket 42",
};

/** Opens a link as the browser would: POST from the link's own page. Returns the response. */
async function open(url: string, headers: Record<string, string> = {}) {
  const { openOperateAsLink } = await import("../lib/operate-as-link.ts");
  const token = new URL(url).pathname.split("/")[2] as string;
  return openOperateAsLink(
    new Request(`${BASE}/operate-as/${token}/start`, {
      method: "POST",
      headers: { origin: BASE, host: "localhost:3000", ...headers },
    }),
    token,
    { system: { operateAs: store } as never, announceEnd: async () => undefined, now: () => clock },
  );
}

/** Starts a session and opens it in this browser, putting its cookie in the jar. */
async function signedInAs(req: Partial<OperateAsRequest> = {}) {
  const link = await (await sessions()).operateAs({ ...START, ...req });
  const res = await open(link.url);
  const cookie = /backcast-operate-as=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  if (!cookie) throw new Error("no cookie");
  jar.set(COOKIE, cookie);
  return link;
}

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv("BACKCAST_BASE_URL", BASE);
  vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "");
  registered.length = 0;
  rows.length = 0;
  events.length = 0;
  jar = new Map();
  requestHeaders = new Headers({ host: "localhost:3000" });
  ownSession = null;
  nonMember = false;
  hook = (e) => void events.push(e);
  activeFlags.length = 0;
});

describe("starting a session", () => {
  it("returns a one-use link on the install's host, read only for 30 minutes, and tells the host", async () => {
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    expect(link.url).toMatch(/^http:\/\/localhost:3000\/operate-as\/[A-Za-z0-9_-]{43}$/);
    expect(link.expiresAt.getTime() - clock).toBe(30 * 60_000);
    expect(link.linkExpiresAt.getTime() - clock).toBe(120_000);
    expect(events).toEqual([
      expect.objectContaining({
        sessionId: link.sessionId,
        workspaceId: WS.id,
        userId: MEMBER.id,
        staff: { name: "Sam Support", email: "sam@support.example" },
        reason: "Ticket 42",
        write: false,
        endedAt: null,
      }),
    ]);
  });

  it("puts the link on the workspace's own host with workspace subdomains", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    expect(link.url).toMatch(/^https:\/\/acme\.example\.com\/operate-as\//);
  });

  it("refuses someone who isn't a member", async () => {
    testPlugin();
    nonMember = true;
    await expect((await sessions()).operateAs(START)).rejects.toThrow(/isn't a member/);
    expect(events).toEqual([]);
  });

  it("refuses a TTL over 30 minutes", async () => {
    testPlugin();
    await expect((await sessions()).operateAs({ ...START, ttlMinutes: 31 })).rejects.toThrow(
      /ttlMinutes/,
    );
  });

  it("ends the session and returns no link when the host's hook fails", async () => {
    testPlugin();
    hook = () => {
      throw new Error("host down");
    };
    await expect((await sessions()).operateAs(START)).rejects.toThrow(/session was ended/);
    expect(rows).toHaveLength(1);
    // Left for the worker's sweep to announce: the host may have taken the start after all.
    expect(rows[0]).toMatchObject({ endReason: "hook_failed", notified: false });
    expect(await store.redeem(rows[0]?.link as string, "x".repeat(43))).toBeNull();
  });

  it("refuses, recording nothing, when there's no address for the link or it's plain http", async () => {
    testPlugin();
    for (const base of ["", "http://backcast.lan", "http://203.0.113.9:3000"]) {
      vi.stubEnv("BACKCAST_BASE_URL", base);
      await expect((await sessions()).operateAs(START), base).rejects.toThrow(
        /BACKCAST_BASE_URL|https/,
      );
    }
    expect(rows).toEqual([]);
    expect(events).toEqual([]);
  });

  it("keeps the link no longer than a shorter session", async () => {
    testPlugin();
    const link = await (await sessions()).operateAs({ ...START, ttlMinutes: 1 });
    expect(link.linkExpiresAt).toEqual(link.expiresAt);
  });
});

describe("opening the link", () => {
  it("opens once, with a fresh HttpOnly cookie, and sends the browser to the workspace", async () => {
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    const res = await open(link.url);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/w/acme");
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(
      /^backcast-operate-as=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=1800; HttpOnly; SameSite=Lax$/,
    );
    // Never the link's own token.
    expect(cookie).not.toContain(new URL(link.url).pathname.split("/")[2]);
    const again = await open(link.url);
    expect(again.headers.get("location")).toBe("/operate-as/invalid");
    expect(again.headers.get("set-cookie")).toBeNull();
  });

  it("doesn't open after its two minutes", async () => {
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    clock += 120_000;
    try {
      expect((await open(link.url)).headers.get("location")).toBe("/operate-as/invalid");
    } finally {
      clock -= 120_000;
    }
  });

  it("records where it was opened from, through a trusted proxy only", async () => {
    vi.stubEnv("BACKCAST_TRUSTED_PROXY_HOPS", "1");
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    await open(link.url, {
      "x-forwarded-for": "198.51.100.1, 203.0.113.7",
      "user-agent": "Test Browser/1.0",
    });
    expect(rows[0]?.client).toEqual({ ip: "203.0.113.7", userAgent: "Test Browser/1.0" });
  });

  it("replaces the browser's session only when the new link opens", async () => {
    testPlugin();
    const first = await signedInAs();
    const held = { cookie: `${COOKIE}=${jar.get(COOKIE)}` };
    // Its own spent link again, or one that isn't valid: the held session keeps running.
    expect((await open(first.url, held)).headers.get("location")).toBe("/operate-as/invalid");
    expect(rows[0]).toMatchObject({ endedAt: null });
    // A new link that opens ends it, and the host hears of that.
    const second = await (await sessions()).operateAs(START);
    expect((await open(second.url, held)).headers.get("location")).toBe("/w/acme");
    expect(rows[0]).toMatchObject({ endReason: "ended" });
    expect(rows[1]).toMatchObject({ linkUsed: true, endedAt: null });
  });

  it("is a __Host- cookie, Secure, over https", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://backcast.example.org");
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    const { openOperateAsLink } = await import("../lib/operate-as-link.ts");
    const token = new URL(link.url).pathname.split("/")[2] as string;
    const res = await openOperateAsLink(
      new Request(`https://backcast.example.org/operate-as/${token}/start`, {
        method: "POST",
        headers: { origin: "https://backcast.example.org" },
      }),
      token,
      { system: { operateAs: store } as never, announceEnd: async () => undefined },
    );
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-backcast-operate-as=.*; Secure$/);
  });

  it("refuses a post from another site, or with no origin, without spending the link", async () => {
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    for (const headers of [
      { origin: "https://evil.example" },
      { origin: "null" },
      { origin: BASE, "sec-fetch-site": "cross-site" },
    ]) {
      const res = await open(link.url, headers);
      expect(res.headers.get("location")).toBe("/operate-as/invalid");
    }
    const { openOperateAsLink } = await import("../lib/operate-as-link.ts");
    const token = new URL(link.url).pathname.split("/")[2] as string;
    const bare = await openOperateAsLink(
      new Request(`${BASE}/operate-as/${token}/start`, { method: "POST" }),
      token,
      { system: { operateAs: store } as never, announceEnd: async () => undefined },
    );
    expect(bare.headers.get("location")).toBe("/operate-as/invalid");
    expect((await open(link.url)).headers.get("location")).toBe("/w/acme");
  });

  it("with workspace subdomains, opens only on the session's workspace's host", async () => {
    vi.stubEnv("BACKCAST_BASE_URL", "https://app.example.com");
    vi.stubEnv("BACKCAST_WORKSPACE_DOMAIN", "example.com");
    testPlugin();
    const link = await (await sessions()).operateAs(START);
    const { openOperateAsLink } = await import("../lib/operate-as-link.ts");
    const token = new URL(link.url).pathname.split("/")[2] as string;
    const post = (host: string) =>
      openOperateAsLink(
        new Request(`https://${host}/operate-as/${token}/start`, {
          method: "POST",
          headers: { origin: `https://${host}`, host },
        }),
        token,
        { system: { operateAs: store } as never, announceEnd: async () => undefined },
      );
    expect((await post("app.example.com")).headers.get("location")).toBe("/operate-as/invalid");
    expect((await post("beta.example.com")).headers.get("location")).toBe("/operate-as/invalid");
    expect((await post("acme.example.com")).headers.get("location")).toBe("/");
  });
});

describe("in a read-only session", () => {
  it("is the member, in the session's workspace only", async () => {
    testPlugin();
    ownSession = { user: { ...STAFF_OWN, name: "Own Account" } };
    await signedInAs();
    const { currentUser } = await import("../lib/session.ts");
    expect(await currentUser()).toEqual({
      id: MEMBER.id,
      email: MEMBER.email,
      name: "Mina Member",
      own: false,
      onlyWorkspace: null,
      sso: null,
    });
    const { myWorkspaces, requireWorkspace } = await import("../lib/workspace.ts");
    expect((await myWorkspaces(MEMBER.id)).map((w) => w.slug)).toEqual(["acme"]);
    await expect(requireWorkspace("beta")).rejects.toThrow("not-found");
  });

  it("never counts as the member being active: not a page load, not a question", async () => {
    testPlugin();
    await signedInAs({ write: true });
    const { currentUser } = await import("../lib/session.ts");
    expect(await currentUser()).toMatchObject({ id: MEMBER.id, own: false });
    // A page load reads through inWorkspace.
    const { inWorkspace, requireWorkspace } = await import("../lib/workspace.ts");
    await inWorkspace(await requireWorkspace("acme"), async () => null);
    // A question to the assistant (a write session may ask).
    const { POST } = await import("../app/api/assistant/route.ts");
    const res = await POST(
      new Request(`${BASE}/api/assistant`, {
        method: "POST",
        headers: {
          origin: BASE,
          host: "localhost:3000",
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          slug: "acme",
          brandId: WS.id,
          conversationId: null,
          question: "How did we do?",
        }),
      }) as never,
    );
    expect(await res.text()).toContain("not in this test");
    expect(activeFlags.map((f) => f.where).sort()).toEqual(["assistant", "page"]);
    expect(activeFlags.every((f) => f.active === false)).toBe(true);
  });

  it("refuses a change in a server action, and lets a read through", async () => {
    testPlugin();
    await signedInAs();
    const { workspaceAction, asError } = await import("../lib/workspace-action.ts");
    const ran: string[] = [];
    const write = workspaceAction(asError, async (_slug: string) => (ran.push("write"), {}), {
      operateAs: "write",
    });
    const read = workspaceAction(asError, async (_slug: string) => (ran.push("read"), {}), {
      operateAs: "read",
    });
    expect(await write("acme")).toEqual({
      error: "You're viewing as Mina Member in read-only mode, so changes are off.",
    });
    await read("acme");
    expect(ran).toEqual(["read"]);
  });

  it("refuses a change in an API route", async () => {
    testPlugin();
    await signedInAs();
    const { readOnly } = await import("../lib/workspace-access.ts");
    expect(await readOnly(WS)).toEqual({
      mode: "read_only",
      message: "You're viewing as Mina Member in read-only mode, so changes are off.",
    });
  });

  it("refuses a question to the assistant, which writes the member's conversation", async () => {
    testPlugin();
    await signedInAs();
    const { POST } = await import("../app/api/assistant/route.ts");
    const res = await POST(
      new Request(`${BASE}/api/assistant`, {
        method: "POST",
        headers: { origin: BASE, host: "localhost:3000", "sec-fetch-site": "same-origin" },
        body: "{}",
      }) as never,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ type: "refused" });
  });

  it("refuses making a workspace, joining the demo and accepting an invitation", async () => {
    testPlugin();
    await signedInAs();
    const { createWorkspaceAction } = await import("../app/(app)/create-actions.ts");
    expect(await createWorkspaceAction({}, form({ name: "New", slug: "new" }))).toMatchObject({
      error: expect.stringMatching(/read-only mode/),
    });
    const { openDemo } = await import("../app/(app)/actions.ts");
    await expect(openDemo()).rejects.toThrow("redirect:/");
    const { acceptInvite } = await import("../app/(auth)/invite/[token]/actions.ts");
    expect(await acceptInvite("x".repeat(43), {})).toMatchObject({
      error: expect.stringMatching(/read-only mode/),
    });
  });

  it("stops at its expiry, never falling back to the browser's own sign-in until it's cleared", async () => {
    testPlugin();
    ownSession = { user: { ...STAFF_OWN, name: "Own Account" } };
    await signedInAs({ ttlMinutes: 5 });
    clock += 6 * 60_000;
    try {
      const { currentUser } = await import("../lib/session.ts");
      await expect(currentUser()).rejects.toThrow("redirect:/operate-as/clear");
      const { GET } = await import("../app/(auth)/operate-as/clear/route.ts");
      const res = await GET();
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/operate-as/ended");
      expect(res.headers.get("set-cookie")).toMatch(/^backcast-operate-as=; Path=\/; Max-Age=0;/);
      // Recorded as expired, at its expiry, and the host told.
      expect(rows[0]).toMatchObject({ endReason: "expired", endedAt: rows[0]?.expiresAt });
      expect(events.at(-1)).toMatchObject({ endedAt: rows[0]?.expiresAt });
      // Once the browser drops the cookie, it's the browser's own again.
      jar = new Map();
      vi.resetModules();
      const again = await import("../lib/session.ts");
      expect(await again.currentUser()).toMatchObject({ id: STAFF_OWN.id });
    } finally {
      clock -= 6 * 60_000;
    }
  });

  it("clears an empty cookie too, and answers a POST the same way", async () => {
    testPlugin();
    jar.set(COOKIE, "");
    const route = await import("../app/(auth)/operate-as/clear/route.ts");
    expect(route.POST).toBe(route.GET);
    const res = await route.POST();
    expect(res.headers.get("location")).toBe("/operate-as/ended");
    expect(res.headers.get("set-cookie")).toMatch(/^backcast-operate-as=; Path=\/; Max-Age=0;/);
  });

  it("clearing leaves a running session alone", async () => {
    testPlugin();
    await signedInAs();
    const { GET } = await import("../app/(auth)/operate-as/clear/route.ts");
    const res = await GET();
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(rows[0]).toMatchObject({ endedAt: null });
  });

  it("tells the host's own pages that the request is a session's", async () => {
    testPlugin();
    expect(await (await sessions()).current()).toBeNull();
    const link = await signedInAs();
    expect(await (await sessions()).current()).toMatchObject({
      sessionId: link.sessionId,
      workspaceId: WS.id,
      userId: MEMBER.id,
      staff: { name: "Sam Support" },
      write: false,
    });
  });

  it("leaves the browser's own sign-in, and the member's, working", async () => {
    testPlugin();
    await signedInAs();
    // Another browser, the member's own, with no session cookie: their own sign-in as ever.
    jar = new Map();
    ownSession = { user: { ...MEMBER, name: "Mina Member" } };
    const { currentUser } = await import("../lib/session.ts");
    expect(await currentUser()).toMatchObject({ id: MEMBER.id });
    const { myWorkspaces } = await import("../lib/workspace.ts");
    expect((await myWorkspaces(MEMBER.id)).map((w) => w.slug)).toEqual(["acme", "beta"]);
  });
});

describe("in a write session", () => {
  it("runs a change declared write, and refuses one that isn't declared", async () => {
    testPlugin();
    await signedInAs({ write: true });
    const { workspaceAction, asError } = await import("../lib/workspace-action.ts");
    const ran: string[] = [];
    const save = workspaceAction(asError, async (_slug: string) => (ran.push("save"), {}), {
      operateAs: "write",
    });
    const undeclared = workspaceAction(asError, async (_slug: string) => (ran.push("other"), {}));
    await save("acme");
    expect(await undeclared("acme")).toEqual({
      error: "That isn't allowed while viewing as Mina Member.",
    });
    expect(ran).toEqual(["save"]);
  });

  it("refuses leaving the workspace, which a read-only workspace allows the member", async () => {
    testPlugin();
    await signedInAs({ write: true });
    const { workspaceAction, asError } = await import("../lib/workspace-action.ts");
    const leave = workspaceAction(
      asError,
      async (_slug: string): Promise<{ error?: string }> => ({}),
      {
        allowReadOnly: () => true,
      },
    );
    expect(await leave("acme")).toEqual({
      error: "That isn't allowed while viewing as Mina Member.",
    });
  });

  it("still refuses every API route that changes a workspace", async () => {
    testPlugin();
    await signedInAs({ write: true });
    const { readOnly } = await import("../lib/workspace-access.ts");
    expect(await readOnly(WS)).toMatchObject({ mode: "read_only" });
  });
});

describe("ending a session", () => {
  it("End session ends it, clears the cookie and tells the host once", async () => {
    testPlugin();
    const link = await signedInAs();
    const { endOperateAsAction } = await import("../app/(auth)/operate-as/actions.ts");
    await expect(endOperateAsAction()).rejects.toThrow("redirect:/operate-as/ended");
    expect(jar.has(COOKIE)).toBe(false);
    expect(rows[0]).toMatchObject({ endReason: "ended" });
    expect(events.map((e) => e.endedAt === null)).toEqual([true, false]);
    expect(events[1]?.sessionId).toBe(link.sessionId);
    // A stale cookie sent again finds nothing.
    jar.set(COOKIE, rows[0]?.cookie as string);
    const { currentOperateAs } = await import("../lib/operate-as.ts");
    expect(await currentOperateAs()).toBeNull();
  });

  it("signing out ends the session, not the browser's own sign-in", async () => {
    testPlugin();
    await signedInAs();
    const { signOut } = await import("../app/(auth)/actions.ts");
    await expect(signOut()).rejects.toThrow("redirect:/operate-as/ended");
    expect(rows[0]).toMatchObject({ endReason: "ended" });
  });

  it("endOperateAs ends one early, only the plugin's own, and tells the host", async () => {
    testPlugin();
    const link = await signedInAs();
    const { operateAsServices } = await import("../lib/operate-as-service.ts");
    expect(await operateAsServices("someone-else").endOperateAs(link.sessionId)).toBe(false);
    expect(await (await sessions()).endOperateAs(link.sessionId)).toBe(true);
    expect(await (await sessions()).endOperateAs(link.sessionId)).toBe(false);
    expect(events.at(-1)).toMatchObject({ sessionId: link.sessionId, endedAt: expect.any(Date) });
    const { currentOperateAs } = await import("../lib/operate-as.ts");
    expect(await currentOperateAs()).toBeNull();
  });

  it("logs a hook that fails at the end, with the session already ended", async () => {
    testPlugin();
    const link = await signedInAs();
    hook = () => Promise.reject(new Error("host down"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await (await sessions()).endOperateAs(link.sessionId)).toBe(true);
      expect(logged).toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });
});
