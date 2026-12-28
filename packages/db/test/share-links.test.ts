// Share links (migration 0036, ADR 0020): only a hash is stored, a presented link finds its
// workspace, brand and view, revoked, expired, archived or wrong links find nothing, and each
// workspace sees and changes only its own links.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  brands,
  connect,
  createShareLink,
  envMasterKeyring,
  listShareLinks,
  parseShareToken,
  postgresError,
  recordShareView,
  revokeReportLinks,
  revokeShareLink,
  shareLinkToken,
  systemDatabase,
  Vault,
  workspaces,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const report = (brand: string, controls: Record<string, unknown> = { month: "latest" }) => ({
  kind: "brand_report" as const,
  id: brand,
  controls,
});

describe("parseShareToken", () => {
  it("reads a token's parts and refuses anything else", () => {
    const secret = "a".repeat(43);
    expect(parseShareToken(`abcdefgh12345678_${secret}`)).toEqual({
      linkId: "abcdefgh12345678",
      secret,
    });
    for (const bad of [
      "",
      `abcdefgh12345678_${secret}x`,
      `ABCDEFGH12345678_${secret}`,
      `abcdefgh1234567_${secret}`,
      `abcdefgh12345678_${"a".repeat(42)}`,
      `abcdefgh12345678-${secret}`,
      `abcdefgh12345678_${secret.slice(1)}=`,
    ]) {
      expect(parseShareToken(bad), bad).toBeNull();
    }
  });
});

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

describe.runIf(adminUrl)("share links", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let admin: pg.Client;
  const vault = new Vault(
    envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
  );
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_share_links");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    for (const [ws, brand] of [
      [A, brandA],
      [B, brandB],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `s${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
      });
    }
  }, 120_000);

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("stores only a hash, and the token finds its workspace, brand and view", async () => {
    const made = await inA((tx) =>
      createShareLink(tx, vault, A, {
        brandId: brandA,
        view: report(brandA),
        label: "  For the  board ",
      }),
    );
    expect(made.token).toMatch(/^[a-z0-9]{16}_[A-Za-z0-9_-]{43}$/);
    const secret = parseShareToken(made.token)?.secret as string;
    const { rows } = await admin.query("select * from share_links");
    expect(JSON.stringify(rows)).not.toContain(secret);

    expect(await system.shareLinkByToken(made.token)).toEqual({
      workspaceId: A,
      workspaceSlug: expect.any(String),
      linkId: made.linkId,
      brandId: brandA,
      view: { kind: "brand_report", id: brandA, controls: { month: "latest" } },
    });
    const [listed] = await inA((tx) => listShareLinks(tx, A, brandA));
    expect(listed).toMatchObject({ linkId: made.linkId, label: "For the board", viewCount: 0 });
    expect(listed).not.toHaveProperty("secretHash");
  });

  it("finds nothing for a wrong secret, an unknown link or garbage", async () => {
    const { token, linkId } = await inA((tx) =>
      createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA) }),
    );
    const wrong = `${linkId}_${"b".repeat(43)}`;
    const unknown = token.replace(linkId, "zzzzzzzzzzzzzzzz");
    for (const bad of [wrong, unknown, "nonsense", "", `${token}x`]) {
      expect(await system.shareLinkByToken(bad), bad).toBeNull();
    }
  });

  it("stops a revoked link at once, and revokes only once", async () => {
    const { token, linkId } = await inA((tx) =>
      createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA) }),
    );
    expect(await system.shareLinkByToken(token)).not.toBeNull();
    expect(await inA((tx) => revokeShareLink(tx, A, linkId))).toBe(true);
    expect(await inA((tx) => revokeShareLink(tx, A, linkId))).toBe(false);
    expect(await system.shareLinkByToken(token)).toBeNull();
  });

  it("stops a link once it expires", async () => {
    const now = new Date("2026-12-09T12:00:00Z");
    const expiresAt = new Date("2026-12-10T08:00:00Z");
    const { token } = await inA((tx) =>
      createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA), expiresAt }, now),
    );
    expect(await system.shareLinkByToken(token, new Date("2026-12-10T07:59:59Z"))).not.toBeNull();
    expect(await system.shareLinkByToken(token, expiresAt)).toBeNull();
    await expect(
      inA((tx) =>
        createShareLink(
          tx,
          vault,
          A,
          { brandId: brandA, view: report(brandA), expiresAt: now },
          now,
        ),
      ),
    ).rejects.toThrow(RangeError);
  });

  it("stops a link once its brand is archived", async () => {
    const archived = randomUUID();
    const { token } = await inA(async (tx) => {
      await tx.insert(brands).values({
        workspaceId: A,
        id: archived,
        name: "old",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      return createShareLink(tx, vault, A, { brandId: archived, view: report(archived) });
    });
    expect(await system.shareLinkByToken(token)).not.toBeNull();
    await admin.query("update brands set archived_at = now() where id = $1", [archived]);
    expect(await system.shareLinkByToken(token)).toBeNull();
  });

  it("refuses a label too long, a view of another brand, and controls that aren't an object", async () => {
    await expect(
      inA((tx) =>
        createShareLink(tx, vault, A, {
          brandId: brandA,
          view: report(brandA),
          label: "x".repeat(81),
        }),
      ),
    ).rejects.toThrow(RangeError);
    await expect(
      inA((tx) => createShareLink(tx, vault, A, { brandId: brandA, view: report(randomUUID()) })),
    ).rejects.toThrow(RangeError);
    await expect(
      inA((tx) =>
        createShareLink(tx, vault, A, {
          brandId: brandA,
          view: { kind: "brand_report", id: brandA, controls: [] as unknown as object } as never,
        }),
      ),
    ).rejects.toThrow(RangeError);
    // The table refuses them too, whatever writes them.
    const { linkId } = await inA((tx) =>
      createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA) }),
    );
    expect(
      (
        await failure(
          admin.query("update share_links set view_id = $1 where link_id = $2", [
            randomUUID(),
            linkId,
          ]),
        )
      )?.code,
    ).toBe("23514");
    expect(
      (
        await failure(
          admin.query("update share_links set controls = '[]' where link_id = $1", [linkId]),
        )
      )?.code,
    ).toBe("23514");
    expect(
      (
        await failure(
          admin.query("update share_links set view_kind = 'internal' where link_id = $1", [linkId]),
        )
      )?.code,
    ).toBe("23514");
  });

  it("opens a live link's sealed copy for the team, and nobody else", async () => {
    const userA = randomUUID();
    await admin.query("insert into users (id, email) values ($1, 'share-a@example.com')", [userA]);
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'member')",
      [A, userA],
    );
    const mine = await inA((tx) =>
      createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA), createdBy: userA }),
    );
    const theirs = await inA((tx) =>
      createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA) }),
    );
    expect(await inA((tx) => shareLinkToken(tx, vault, A, mine.linkId))).toBe(mine.token);
    expect(await inA((tx) => shareLinkToken(tx, vault, A, mine.linkId, { createdBy: userA }))).toBe(
      mine.token,
    );
    // A member's own only.
    expect(
      await inA((tx) => shareLinkToken(tx, vault, A, theirs.linkId, { createdBy: userA })),
    ).toBeNull();
    expect(await inA((tx) => revokeShareLink(tx, A, theirs.linkId, { createdBy: userA }))).toBe(
      false,
    );
    // Another workspace can't open it.
    expect(await inB((tx) => shareLinkToken(tx, vault, A, mine.linkId))).toBeNull();
    // The sealed copy only opens for its own row.
    const { rows } = await admin.query<{ token_sealed: string }>(
      "select token_sealed from share_links where link_id = $1",
      [mine.linkId],
    );
    expect(rows[0]?.token_sealed).not.toContain(parseShareToken(mine.token)?.secret);
    await admin.query("update share_links set token_sealed = $1 where link_id = $2", [
      rows[0]?.token_sealed,
      theirs.linkId,
    ]);
    await expect(inA((tx) => shareLinkToken(tx, vault, A, theirs.linkId))).rejects.toThrow();
    // Revoked: nothing to copy.
    expect(await inA((tx) => revokeShareLink(tx, A, mine.linkId, { createdBy: userA }))).toBe(true);
    expect(await inA((tx) => shareLinkToken(tx, vault, A, mine.linkId))).toBeNull();
  });

  it("has nothing to copy once a link expires", async () => {
    const now = new Date("2026-12-09T12:00:00Z");
    const { linkId } = await inA((tx) =>
      createShareLink(
        tx,
        vault,
        A,
        { brandId: brandA, view: report(brandA), expiresAt: new Date("2026-12-10T00:00:00Z") },
        now,
      ),
    );
    expect(await inA((tx) => shareLinkToken(tx, vault, A, linkId, { now }))).not.toBeNull();
    expect(
      await inA((tx) =>
        shareLinkToken(tx, vault, A, linkId, { now: new Date("2026-12-10T00:00:00Z") }),
      ),
    ).toBeNull();
  });

  it("counts views inside the workspace", async () => {
    const { linkId } = await inA((tx) =>
      createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA) }),
    );
    const at = new Date("2026-12-09T10:00:00Z");
    await inA((tx) => recordShareView(tx, A, linkId, at));
    await inA((tx) => recordShareView(tx, A, linkId, at));
    const link = (await inA((tx) => listShareLinks(tx, A, brandA))).find(
      (l) => l.linkId === linkId,
    );
    expect(link).toMatchObject({ viewCount: 2, lastViewedAt: at });
    // B counting A's link changes nothing.
    await inB((tx) => recordShareView(tx, A, linkId, new Date()));
    const after = (await inA((tx) => listShareLinks(tx, A, brandA))).find(
      (l) => l.linkId === linkId,
    );
    expect(after?.viewCount).toBe(2);
  });

  it("keeps each workspace's links to itself", async () => {
    const { linkId, token } = await inB((tx) =>
      createShareLink(tx, vault, B, { brandId: brandB, view: report(brandB) }),
    );
    expect((await inA((tx) => listShareLinks(tx, A, brandA))).map((l) => l.linkId)).not.toContain(
      linkId,
    );
    // A can't list, revoke or write B's links, nor share B's brand from A.
    expect(await inA((tx) => listShareLinks(tx, B, brandB))).toEqual([]);
    expect(await inA((tx) => revokeShareLink(tx, B, linkId))).toBe(false);
    expect(
      (
        await failure(
          inA((tx) => createShareLink(tx, vault, B, { brandId: brandB, view: report(brandB) })),
        )
      )?.code,
    ).toBe("42501");
    expect(
      (
        await failure(
          inA((tx) => createShareLink(tx, vault, A, { brandId: brandB, view: report(brandB) })),
        )
      )?.code,
    ).toBe("23503");
    expect(await system.shareLinkByToken(token)).not.toBeNull();

    // With no workspace set, the app role sees no links at all, and may never delete one.
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      expect((await app.query("select 1 from share_links")).rows).toEqual([]);
      expect((await failure(app.query("delete from share_links")))?.code).toBe("42501");
    } finally {
      await app.end();
    }
  });

  it("lets the system role find links and revoke them, and change nothing else", async () => {
    const sys = new pg.Client({ connectionString: db.systemUrl });
    await sys.connect();
    try {
      expect((await sys.query("select 1 from share_links")).rows.length).toBeGreaterThan(0);
      // For an address's owner taking over the account that made them (ADR 0065).
      await sys.query("begin");
      await sys.query("update share_links set revoked_at = now() where revoked_at is null");
      await sys.query("rollback");
      for (const change of [
        "update share_links set secret_hash = repeat('0', 64)",
        "update share_links set expires_at = null",
        "update share_links set view_id = brand_id",
        "delete from share_links",
      ]) {
        expect((await failure(sys.query(change)))?.code, change).toBe("42501");
      }
    } finally {
      await sys.end();
    }
  });

  describe("saved reports (migration 0045)", () => {
    const published = randomUUID();
    const draft = randomUUID();
    const otherBrand = randomUUID();
    const savedReport = (id: string) => ({ kind: "saved_report" as const, id, controls: {} });

    beforeAll(async () => {
      // As the owner: a published report and a draft of brand A, and a published one of brand B.
      for (const [ws, brand, id, version] of [
        [A, brandA, published, 1],
        [A, brandA, draft, null],
        [B, brandB, otherBrand, 1],
      ] as const) {
        await admin.query(
          "insert into reports (workspace_id, id, brand_id, name, definition, published_version) values ($1, $2, $3, 'r', '{}', $4)",
          [ws, id, brand, version],
        );
      }
    });

    it("links to a published report of its brand, and lists that report's links alone", async () => {
      const made = await inA((tx) =>
        createShareLink(tx, vault, A, { brandId: brandA, view: savedReport(published) }),
      );
      expect(await system.shareLinkByToken(made.token)).toEqual({
        workspaceId: A,
        workspaceSlug: expect.any(String),
        linkId: made.linkId,
        brandId: brandA,
        view: { kind: "saved_report", id: published, controls: {} },
      });
      const listed = await inA((tx) => listShareLinks(tx, A, brandA, "saved_report", published));
      expect(listed.map((l) => l.linkId)).toEqual([made.linkId]);
      expect(await inA((tx) => listShareLinks(tx, A, brandA, "saved_report", draft))).toEqual([]);
    });

    it("refuses a draft never published, another brand's report, and a made-up one", async () => {
      for (const id of [draft, otherBrand, randomUUID()]) {
        await expect(
          inA((tx) => createShareLink(tx, vault, A, { brandId: brandA, view: savedReport(id) })),
        ).rejects.toThrow(RangeError);
      }
    });

    it("keeps each workspace's report links to itself", async () => {
      const { linkId } = await inB((tx) =>
        createShareLink(tx, vault, B, { brandId: brandB, view: savedReport(otherBrand) }),
      );
      expect(await inA((tx) => listShareLinks(tx, B, brandB, "saved_report", otherBrand))).toEqual(
        [],
      );
      expect(await inA((tx) => revokeReportLinks(tx, B, otherBrand))).toBe(0);
      const [still] = await inB((tx) => listShareLinks(tx, B, brandB, "saved_report", otherBrand));
      expect(still).toMatchObject({ linkId, revokedAt: null });
    });

    it("revokes every live link to a report as it's deleted, and only those", async () => {
      const keep = await inA((tx) =>
        createShareLink(tx, vault, A, { brandId: brandA, view: report(brandA) }),
      );
      const gone = await inA((tx) =>
        createShareLink(tx, vault, A, { brandId: brandA, view: savedReport(published) }),
      );
      expect(await inA((tx) => revokeReportLinks(tx, A, published))).toBeGreaterThanOrEqual(1);
      expect(await system.shareLinkByToken(gone.token)).toBeNull();
      expect(await system.shareLinkByToken(keep.token)).not.toBeNull();
      expect(await inA((tx) => revokeReportLinks(tx, A, published))).toBe(0);
    });
  });
});
