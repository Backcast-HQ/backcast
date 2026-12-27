// Carrying out recorded Shopify shop/redact requests: the job erases in the request's own
// workspace only, marks it done (erased, or kept for review), retries on failure, and the sweep
// sends the job again for any request not done.
import { randomBytes, randomUUID } from "node:crypto";
import {
  brands,
  connect,
  judgeShopifyLogins,
  connectionLogins,
  connections,
  envMasterKeyring,
  listAuditEvents,
  logins,
  putCredentials,
  recordShopRedaction,
  shopRedaction,
  systemDatabase,
  Vault,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { ShopifyClientCredentialsError, ShopifyGrantGoneError } from "@backcast/connector-shopify";
import { ReauthRequiredError } from "@backcast/connectors-sdk";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  carryOutShopRedaction,
  shopifyGrant,
  sweepShopRedactions,
  type Grant,
} from "../src/shop-redact.ts";

const quiet = { info: () => {}, warn: () => {}, error: () => {} };
const SHOP = "gone-store.myshopify.com";
const APP = "our-app-client-id";

describe.runIf(adminUrl)("carryOutShopRedaction", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let vault: Vault;
  const A = randomUUID();
  const B = randomUUID();
  const ids = {
    connA: randomUUID(),
    loginA: randomUUID(),
    connB: randomUUID(),
    loginB: randomUUID(),
  };
  const system = { pendingShopRedactions: async () => [] };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_shop_redact");
    conn = connect(db.appUrl, { max: 2 });
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
    // The same store, connected through the same app, in two workspaces.
    for (const [ws, connId, loginId] of [
      [A, ids.connA, ids.loginA],
      [B, ids.connB, ids.loginB],
    ] as const) {
      const brandId = randomUUID();
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "ws", slug: `ws-${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brandId,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values({
          workspaceId: ws,
          id: connId,
          brandId,
          provider: "shopify",
          externalAccountId: SHOP,
          name: SHOP,
        });
        await tx.insert(logins).values({
          workspaceId: ws,
          id: loginId,
          provider: "shopify",
          label: "Shopify",
          identityKey: loginId,
          createdAt: new Date("2026-12-01T00:00:00Z"),
        });
        await tx.insert(connectionLogins).values({
          workspaceId: ws,
          connectionId: connId,
          loginId,
          provider: "shopify",
          priority: 0,
        });
        await putCredentials(tx, vault, ws, loginId, {
          credentials: { shop: SHOP, accessToken: "shpat_test", clientId: APP },
          expiresAt: null,
        });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  const record = (ws: string, uninstalledBy: Date) =>
    conn.tenant.withWorkspace(ws, (tx) =>
      recordShopRedaction(tx, ws, { clientId: APP, shop: SHOP, uninstalledBy }),
    );
  const exists = async (ws: string, id: string) =>
    (
      await conn.tenant.withWorkspace(ws, (tx) =>
        tx.select().from(connections).where(eq(connections.id, id)),
      )
    ).length > 0;
  const run = (ws: string, redactionId: string, grant: Grant) =>
    carryOutShopRedaction(
      { db: conn, vault, system, log: quiet, grant },
      { workspaceId: ws, redactionId },
    );

  it("records a request once, however often Shopify retries it", async () => {
    const at = new Date("2026-12-05T00:00:00Z");
    expect(await record(A, at)).toBe(await record(A, at));
  });

  it("keeps a login Shopify still honors, and marks the request for review", async () => {
    const id = await record(A, new Date("2026-12-06T00:00:00Z"));
    expect(await run(A, id, async () => "live")).toBe("review");
    expect(await exists(A, ids.connA)).toBe(true);
    // Done is done: running it again changes nothing.
    expect(await run(A, id, async () => "revoked")).toBe("done");
    expect(await exists(A, ids.connA)).toBe(true);
  });

  it("tries again when Shopify can't answer, for a day, then leaves it for review", async () => {
    const id = await record(A, new Date("2026-12-06T12:00:00Z"));
    await expect(run(A, id, async () => "unknown")).rejects.toThrow(/didn't answer/);
    expect((await conn.tenant.withWorkspace(A, (tx) => shopRedaction(tx, id)))?.doneAt).toBeNull();
    const later = () => new Date(Date.now() + 2 * 86_400_000);
    expect(
      await carryOutShopRedaction(
        { db: conn, vault, system, log: quiet, grant: async () => "unknown", now: later },
        { workspaceId: A, redactionId: id },
      ),
    ).toBe("review");
    expect(await exists(A, ids.connA)).toBe(true);
  });

  it("without the sweep to try again, leaves an unanswered login for review at once", async () => {
    const id = await record(A, new Date("2026-12-06T18:00:00Z"));
    expect(
      await carryOutShopRedaction(
        { db: conn, vault, log: quiet, grant: async () => "unknown" },
        { workspaceId: A, redactionId: id },
      ),
    ).toBe("review");
  });

  it("retries on a failure, leaving the request to be done", async () => {
    const id = await record(A, new Date("2026-12-07T00:00:00Z"));
    await expect(
      run(A, id, async () => {
        throw new Error("network down");
      }),
    ).rejects.toThrow();
    const left = await conn.tenant.withWorkspace(A, (tx) => shopRedaction(tx, id));
    expect(left?.doneAt).toBeNull();
  });

  it("erases in the request's own workspace only, and marks it erased", async () => {
    const id = await record(A, new Date("2026-12-08T00:00:00Z"));
    const audit = async (workspaceId: string) => ({
      workspaceId,
      actor: { kind: "system" as const },
    });
    const erased = await carryOutShopRedaction(
      { db: conn, vault, system, log: quiet, grant: async () => "revoked", audit },
      { workspaceId: A, redactionId: id },
    );
    expect(erased).toBe("erased");
    expect(await exists(A, ids.connA)).toBe(false);
    // Where a host keeps an audit log (ADR 0061), it says what went, and that no person did it.
    const { events } = await conn.tenant.withWorkspace(A, (tx) => listAuditEvents(tx));
    expect(new Set(events.map((e) => e.action))).toEqual(
      new Set(["connection.removed", "login.removed"]),
    );
    for (const e of events) expect(e.actor).toEqual({ kind: "system" });
    // The same store and app in another workspace is that workspace's own business.
    expect(await exists(B, ids.connB)).toBe(true);
    const done = await conn.tenant.withWorkspace(A, (tx) => shopRedaction(tx, id));
    expect(done?.doneAt).not.toBeNull();
  });

  it("lists requests not yet done, in every workspace, for the sweep", async () => {
    const system = systemDatabase(db.systemUrl);
    try {
      const pending = await system.pendingShopRedactions(
        new Date(Date.now() - 86_400_000),
        new Date(Date.now() + 60_000),
      );
      // The failed one in A is still to do; the done ones aren't listed.
      expect(pending.every((p) => p.workspaceId === A || p.workspaceId === B)).toBe(true);
      expect(pending.length).toBeGreaterThanOrEqual(1);
      for (const p of pending) {
        const row = await conn.tenant.withWorkspace(p.workspaceId, (tx) => shopRedaction(tx, p.id));
        expect(row?.doneAt).toBeNull();
      }
    } finally {
      await system.close();
    }
  });

  it("can't carry out another workspace's request", async () => {
    const id = await record(B, new Date("2026-12-08T00:00:00Z"));
    expect(await run(A, id, async () => "revoked")).toBe("missing");
    expect(await exists(B, ids.connB)).toBe(true);
  });
});

describe("sweepShopRedactions", () => {
  it("sends every pending request again, however old, and logs ones over a day old", async () => {
    const now = new Date("2026-12-09T12:00:00Z");
    const asked: [Date, Date][] = [];
    const pending = [
      { workspaceId: "w", id: "old", receivedAt: new Date("2026-10-01T00:00:00Z") },
      { workspaceId: "w", id: "new", receivedAt: new Date("2026-12-09T11:00:00Z") },
    ];
    const sent: unknown[] = [];
    const errors: { msg: string; fields?: Record<string, unknown> }[] = [];
    const n = await sweepShopRedactions({
      system: {
        pendingShopRedactions: async (from, to) => {
          asked.push([from, to]);
          return pending;
        },
      },
      log: {
        ...quiet,
        error: (msg, fields) => errors.push({ msg, ...(fields ? { fields } : {}) }),
      },
      send: async (ids) => sent.push(ids),
      now: () => now,
    });
    expect(n).toBe(2);
    expect(sent).toEqual([
      { workspaceId: "w", redactionId: "old" },
      { workspaceId: "w", redactionId: "new" },
    ]);
    // Not the last ten minutes, whose first job may still be running; no lower bound.
    expect(asked).toEqual([[new Date(0), new Date(now.getTime() - 10 * 60_000)]]);
    expect(errors).toEqual([expect.objectContaining({ fields: { redactions: ["old"] } })]);
  });
});

describe("shopifyGrant", () => {
  const creds = { shop: "a-shop.myshopify.com", accessToken: "shpat_test", clientId: "app" };
  const answer =
    (status: number, body: unknown = {}) =>
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });

  it("is live when the shop answers with its token", async () => {
    const shop = {
      name: "A shop",
      ianaTimezone: "UTC",
      currencyCode: "USD",
      myshopifyDomain: "a-shop.myshopify.com",
    };
    expect(await shopifyGrant(creds, answer(200, { data: { shop } }))).toBe("live");
  });

  it("is revoked when Shopify refuses the token, as after an uninstall", async () => {
    expect(await shopifyGrant(creds, answer(401))).toBe("revoked");
  });

  it("is unknown for anything else: a 403, an outage, no network, or credentials it can't read", async () => {
    expect(await shopifyGrant(creds, answer(403))).toBe("unknown");
    expect(await shopifyGrant(creds, answer(404))).toBe("unknown");
    expect(await shopifyGrant(creds, answer(503))).toBe("unknown");
    expect(
      await shopifyGrant(creds, async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBe("unknown");
    expect(await shopifyGrant({ shop: "a-shop.myshopify.com" }, answer(401))).toBe("unknown");
  });

  describe("an expiring token", () => {
    const expiring = { ...creds, refreshToken: "r" };
    const fresh = { ...expiring, accessToken: "shpat_fresh", refreshToken: "r2" };

    it("is unknown without a way to refresh it under the login's lock", async () => {
      const asked: string[] = [];
      const res = await shopifyGrant(expiring, async (request) => {
        asked.push(new URL(request.url).pathname);
        return answer(401)();
      });
      expect(res).toBe("unknown");
      expect(asked).toEqual([]);
    });

    it("is revoked when Shopify refuses its refresh token, as an uninstall leaves it", async () => {
      const gone = async () => {
        throw new ShopifyGrantGoneError("refused");
      };
      expect(await shopifyGrant(expiring, answer(200), gone)).toBe("revoked");
    });

    it("treats a pasted app's 24-hour token the same: its 401 proves nothing until fresh", async () => {
      const pasted = { ...creds, clientSecret: "s" };
      expect(await shopifyGrant(pasted, answer(401))).toBe("unknown");
      expect(await shopifyGrant(pasted, answer(401), async () => pasted)).toBe("revoked");
      // A day or more after the uninstall the token has lapsed, and Shopify refuses the uninstalled
      // app a new one: that's the revocation itself. Anything else still says nothing.
      const refused = async () => {
        throw new ShopifyClientCredentialsError("refused (400)");
      };
      expect(await shopifyGrant(pasted, answer(200), refused)).toBe("revoked");
      const noSecret = async () => {
        throw new ReauthRequiredError("no secret");
      };
      expect(await shopifyGrant(pasted, answer(200), noSecret)).toBe("unknown");
      // A sign-in's refusal of anything but its refresh token stays unknown.
      expect(await shopifyGrant(expiring, answer(200), refused)).toBe("unknown");
    });

    it("keeps another app's pasted client ID and secret without reporting it", async () => {
      const at = new Date("2026-12-01T00:00:00Z");
      const found = [
        {
          id: "other",
          createdAt: at,
          sealed: "x",
          credentials: { ...creds, clientId: "store-own-app", clientSecret: "s" },
        },
        {
          id: "same",
          createdAt: at,
          sealed: "y",
          credentials: { ...creds, clientId: "our-app", clientSecret: "s" },
        },
      ];
      const asked: string[] = [];
      const judged = await judgeShopifyLogins(found, {
        clientId: "our-app",
        uninstalledBy: new Date("2026-12-02T00:00:00Z"),
        grant: async (_c, loginId) => {
          asked.push(loginId);
          return "revoked";
        },
      });
      expect(asked).toEqual(["same"]);
      expect(judged.ours.map((l) => l.id)).toEqual(["same"]);
      expect(judged.unclear).toBe(0);
    });

    it("is unknown when it can't be refreshed for another reason (the app was removed)", async () => {
      const noApp = async () => {
        throw new ReauthRequiredError("no secret");
      };
      expect(await shopifyGrant(expiring, answer(200), noApp)).toBe("unknown");
    });

    it("asks the shop with the fresh token: live, or revoked on a 401", async () => {
      const shop = {
        name: "A shop",
        ianaTimezone: "UTC",
        currencyCode: "USD",
        myshopifyDomain: "a-shop.myshopify.com",
      };
      const sent: string[] = [];
      const live = await shopifyGrant(
        expiring,
        async (request) => {
          sent.push(request.headers.get("x-shopify-access-token") ?? "");
          return answer(200, { data: { shop } })();
        },
        async () => fresh,
      );
      expect(live).toBe("live");
      expect(sent).toEqual(["shpat_fresh"]);
      expect(await shopifyGrant(expiring, answer(401), async () => fresh)).toBe("revoked");
    });
  });
});
