// The team's side of share links (ADR 0020): owners and admins make, see, copy and revoke every
// link; a member makes and revokes none, and sees and copies only links they made before that
// changed; another workspace sees none of them.
import { randomBytes, randomUUID } from "node:crypto";
import {
  brands,
  connect,
  createReport,
  createShareLink,
  envMasterKeyring,
  lastActive,
  systemDatabase,
  memberships,
  publishReport,
  users,
  Vault,
  workspaces,
  type Connection,
  type MembershipRole,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  copyLink,
  describeView,
  lastDay,
  loadShareLinks,
  makeShareLink,
  revokeLink,
} from "../lib/share-links.ts";
import {
  canManageAllShareLinks,
  canShareReports,
  NewShareLinkForm,
} from "../lib/share-link-forms.ts";
import { openShareLink, resolveShareLink } from "../lib/shared-view.ts";

const W = randomUUID();
const other = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const owner = randomUUID();
const member = randomUUID();
const admin = randomUUID();
const outsider = randomUUID();
const NOW = new Date("2026-12-15T17:00:00Z");
const DEFINITION = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "none", interactive: false },
  ],
  tabs: [{ id: "one", name: "One", modules: [{ id: "t", type: "text", body: "Hi" }] }],
};

describe("canManageAllShareLinks", () => {
  it("lets only owners and admins manage every link", () => {
    expect(canManageAllShareLinks("owner")).toBe(true);
    expect(canManageAllShareLinks("admin")).toBe(true);
    expect(canManageAllShareLinks("member")).toBe(false);
  });
});

describe("canShareReports", () => {
  it("lets only owners and admins make and revoke links", () => {
    expect(canShareReports("owner")).toBe(true);
    expect(canShareReports("admin")).toBe(true);
    expect(canShareReports("member")).toBe(false);
  });
});

describe("NewShareLinkForm", () => {
  it("takes a saved report only: brand links can't be made any more", () => {
    const common = { slug: "w", brandId: brand, label: "", through: "" };
    for (const old of [
      { ...common, kind: "brand_report", month: "latest" },
      { ...common, kind: "brand_overview", range: "last-28", compare: "none", metric: "" },
    ]) {
      const parsed = NewShareLinkForm.safeParse(old);
      expect(parsed.success).toBe(false);
      // On the kind, so the action answers not found rather than a field error.
      expect(parsed.error?.issues[0]?.path[0]).toBe("kind");
    }
    expect(
      NewShareLinkForm.safeParse({ ...common, kind: "saved_report", reportId: brand }).success,
    ).toBe(true);
  });
});

describe("describeView and lastDay", () => {
  it("say what a link shows, and its last day in the brand's zone", () => {
    expect(
      describeView(
        { kind: "brand_report", brandId: brand, controls: { month: "latest" } },
        "en-US",
      ),
    ).toBe("Report · latest complete month");
    expect(
      describeView(
        { kind: "brand_report", brandId: brand, controls: { month: "2026-11" } },
        "en-US",
      ),
    ).toBe("Report · November 2026");
    expect(
      describeView({
        kind: "brand_overview",
        brandId: brand,
        controls: { range: "last-28", compare: "previous_year", metric: null },
      }),
    ).toBe("Overview · Last 28 days, vs same days last year");
    expect(describeView(null)).toBe("A view this version can't open");
    expect(lastDay(new Date("2026-12-11T07:00:00Z"), "America/Denver")).toBe("2026-12-10");
  });
});

describe.runIf(adminUrl)("share links for the team", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let c: Connection;
  const vault = new Vault(
    envMasterKeyring({ NODE_ENV: "test", BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
  );
  const inW = <T>(fn: (tx: ScopedTx) => Promise<T>) => c.tenant.withWorkspace(W, fn);
  const as = (userId: string, role: MembershipRole) => ({ workspaceId: W, userId, role });
  const ids = { published: "", draft: "" };
  const report = (reportId = ids.published) => ({
    brandId: brand,
    kind: "saved_report" as const,
    reportId,
    label: "",
    through: "",
  });
  /** A link a member made before members stopped making them: the form can't make one now. */
  const membersOldLink = (label: string) =>
    inW((tx) =>
      createShareLink(
        tx,
        vault,
        W,
        {
          brandId: brand,
          view: { kind: "saved_report", id: ids.published, controls: {} },
          label,
          createdBy: member,
        },
        NOW,
      ),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_share_links");
    c = connect(db.appUrl, { max: 2 });
    for (const [id, email] of [
      [owner, "share-owner@example.com"],
      [member, "share-member@example.com"],
      [admin, "share-admin@example.com"],
      [outsider, "share-outsider@example.com"],
    ] as const) {
      await c.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    for (const [ws, b, people] of [
      [
        W,
        brand,
        [
          [owner, "owner"],
          [member, "member"],
          [admin, "admin"],
        ],
      ],
      [other, otherBrand, [[outsider, "owner"]]],
    ] as const) {
      await c.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: "w", slug: `sl-${ws.slice(0, 8)}` });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: b,
          name: "Store",
          reportingTimeZone: "America/Denver",
          reportingCurrency: "USD",
        });
        for (const [userId, role] of people) {
          await tx.insert(memberships).values({ workspaceId: ws, userId, role });
        }
      });
    }
    await inW(async (tx) => {
      const made = { brandId: brand, userId: owner, definition: DEFINITION };
      const published = await createReport(tx, { ...made, name: "Monthly" });
      await publishReport(tx, {
        brandId: brand,
        id: published.id,
        loadedAt: published.updatedAt,
        userId: owner,
      });
      ids.published = published.id;
      ids.draft = (await createReport(tx, { ...made, name: "Draft" })).id;
    });
  }, 120_000);

  afterAll(async () => {
    await c?.close();
    await db?.drop();
  });

  it("lets an admin make a link, ending at the end of the chosen day in the brand's zone", async () => {
    const made = await inW((tx) =>
      makeShareLink(tx, vault, as(admin, "admin"), { ...report(), through: "2026-12-31" }, NOW),
    );
    if (!made.ok) throw new Error("not made");
    const rows = await inW((tx) => loadShareLinks(tx, as(admin, "admin"), brand, NOW));
    const row = rows.find((l) => l.linkId === made.linkId);
    expect(row?.expiresAt?.toISOString()).toBe("2027-01-01T07:00:00.000Z");
    expect(row?.madeBy).toBe("share-admin@example.com");
    expect(row?.revocable).toBe(true);
  });

  it("refuses a member's link, and makes nothing", async () => {
    const before = await inW((tx) => loadShareLinks(tx, as(owner, "owner"), brand, NOW));
    expect(
      await inW((tx) => makeShareLink(tx, vault, as(member, "member"), report(), NOW)),
    ).toEqual({ ok: false, error: "Only owners and admins make and revoke share links." });
    const after = await inW((tx) => loadShareLinks(tx, as(owner, "owner"), brand, NOW));
    expect(after).toHaveLength(before.length);
  });

  it("refuses a day that has passed, and a report never published", async () => {
    // Today in Denver is December 15.
    expect(
      await inW((tx) =>
        makeShareLink(tx, vault, as(owner, "owner"), { ...report(), through: "2026-12-14" }, NOW),
      ),
    ).toEqual({ ok: false, field: "through", error: "That day has already passed." });
    expect(
      await inW((tx) => makeShareLink(tx, vault, as(owner, "owner"), report(ids.draft), NOW)),
    ).toEqual({ ok: false, error: "Publish this report first: a link shows what's published." });
  });

  it("shows and copies a member's own links only, revoking none, and every link for an owner", async () => {
    const mine = await membersOldLink("mine");
    const theirs = await inW((tx) =>
      makeShareLink(tx, vault, as(owner, "owner"), { ...report(), label: "theirs" }, NOW),
    );
    if (!theirs.ok) throw new Error("not made");

    const memberSees = await inW((tx) => loadShareLinks(tx, as(member, "member"), brand, NOW));
    expect(memberSees.map((l) => l.linkId)).toContain(mine.linkId);
    expect(memberSees.map((l) => l.linkId)).not.toContain(theirs.linkId);
    expect(memberSees.every((l) => !l.revocable)).toBe(true);
    const ownerSees = await inW((tx) => loadShareLinks(tx, as(owner, "owner"), brand, NOW));
    expect(ownerSees.map((l) => l.linkId)).toEqual(
      expect.arrayContaining([mine.linkId, theirs.linkId]),
    );

    expect(await inW((tx) => copyLink(tx, vault, as(member, "member"), mine.linkId, NOW))).toBe(
      mine.token,
    );
    expect(
      await inW((tx) => copyLink(tx, vault, as(member, "member"), theirs.linkId, NOW)),
    ).toBeNull();
    expect(await inW((tx) => copyLink(tx, vault, as(owner, "owner"), mine.linkId, NOW))).toBe(
      mine.token,
    );

    expect(await inW((tx) => revokeLink(tx, as(member, "member"), theirs.linkId, NOW))).toBe(
      "forbidden",
    );
    expect(await inW((tx) => revokeLink(tx, as(member, "member"), mine.linkId, NOW))).toBe(
      "forbidden",
    );
    expect(await inW((tx) => revokeLink(tx, as(owner, "owner"), mine.linkId, NOW))).toBe(true);
    const after = await inW((tx) => loadShareLinks(tx, as(owner, "owner"), brand, NOW));
    expect(after.find((l) => l.linkId === mine.linkId)?.state).toBe("revoked");
    expect(after.find((l) => l.linkId === theirs.linkId)?.state).toBe("live");
    // Live links first.
    expect(after.findIndex((l) => l.state !== "live")).toBeGreaterThan(
      after.findLastIndex((l) => l.state === "live"),
    );
  });

  it("lets an admin see, copy and revoke a member's link", async () => {
    const one = await membersOldLink("one");
    const adminSees = await inW((tx) => loadShareLinks(tx, as(admin, "admin"), brand, NOW));
    expect(adminSees.map((l) => l.linkId)).toContain(one.linkId);
    expect(await inW((tx) => copyLink(tx, vault, as(admin, "admin"), one.linkId, NOW))).toBe(
      one.token,
    );
    expect(await inW((tx) => revokeLink(tx, as(admin, "admin"), one.linkId, NOW))).toBe(true);
    // Revoked once is revoked: the second time stops nothing.
    expect(await inW((tx) => revokeLink(tx, as(admin, "admin"), one.linkId, NOW))).toBe(false);
    expect(
      await inW((tx) => copyLink(tx, vault, as(member, "member"), one.linkId, NOW)),
    ).toBeNull();
  });

  it("lists an older brand link to the member who made it, for an admin to revoke", async () => {
    // Made as an earlier version did: the form can't make one now.
    const old = await inW((tx) =>
      createShareLink(
        tx,
        vault,
        W,
        {
          brandId: brand,
          view: { kind: "brand_report", id: brand, controls: { month: "latest" } },
          label: "old",
          createdBy: member,
        },
        NOW,
      ),
    );
    const listed = (who: ReturnType<typeof as>) =>
      inW(async (tx) =>
        (await loadShareLinks(tx, who, brand, NOW)).filter((l) => l.linkId === old.linkId),
      );
    expect(await listed(as(admin, "member"))).toEqual([]);
    expect(await inW((tx) => revokeLink(tx, as(admin, "member"), old.linkId, NOW))).toBe(
      "forbidden",
    );
    const [mine] = await listed(as(member, "member"));
    expect(mine).toMatchObject({ kind: "brand_report", state: "live", revocable: false });
    expect(await inW((tx) => revokeLink(tx, as(member, "member"), old.linkId, NOW))).toBe(
      "forbidden",
    );
    expect(await inW((tx) => revokeLink(tx, as(admin, "admin"), old.linkId, NOW))).toBe(true);
  });

  it("shows a plugin's link to owners and admins, who revoke it as any other", async () => {
    const { linkId } = await inW((tx) =>
      createShareLink(
        tx,
        vault,
        W,
        {
          brandId: brand,
          view: { kind: "saved_report", id: ids.published, controls: {} },
          label: "By a plugin",
          plugin: "@example/host",
        },
        NOW,
      ),
    );
    const seen = (userId: string, role: MembershipRole) =>
      inW((tx) => loadShareLinks(tx, as(userId, role), brand, NOW, ids.published)).then((rows) =>
        rows.find((r) => r.linkId === linkId),
      );
    expect(await seen(member, "member")).toBeUndefined();
    expect(await seen(admin, "admin")).toMatchObject({
      plugin: "@example/host",
      madeBy: null,
      revocable: true,
      state: "live",
    });
    expect(await inW((tx) => copyLink(tx, vault, as(member, "member"), linkId, NOW))).toBeNull();
    expect(await inW((tx) => revokeLink(tx, as(admin, "admin"), linkId, NOW))).toBe(true);
    expect(await seen(owner, "owner")).toMatchObject({ state: "revoked" });
  });

  it("keeps each workspace's links to itself", async () => {
    const made = await inW((tx) => makeShareLink(tx, vault, as(owner, "owner"), report(), NOW));
    if (!made.ok) throw new Error("not made");
    const outsiderWho = { workspaceId: other, userId: outsider, role: "owner" as const };
    await c.tenant.withWorkspace(other, async (tx) => {
      expect(await loadShareLinks(tx, { ...outsiderWho, workspaceId: W }, brand, NOW)).toEqual([]);
      expect(await copyLink(tx, vault, { ...outsiderWho, workspaceId: W }, made.linkId, NOW)).toBe(
        null,
      );
      expect(await revokeLink(tx, { ...outsiderWho, workspaceId: W }, made.linkId, NOW)).toBe(
        false,
      );
      // Nor can it share this workspace's brand from its own.
      expect(
        await makeShareLink(tx, vault, outsiderWho, { ...report(), brandId: brand }, NOW),
      ).toEqual({ ok: false, error: "This brand no longer exists." });
    });
    expect(await inW((tx) => copyLink(tx, vault, as(owner, "owner"), made.linkId, NOW))).toBe(
      made.token,
    );
  });

  it("never counts a share link's view as anyone being active", async () => {
    const made = await inW((tx) => makeShareLink(tx, vault, as(owner, "owner"), report(), NOW));
    if (!made.ok) throw new Error("the link wasn't made");
    const system = systemDatabase(db.systemUrl);
    try {
      // The link opens: its view is read and counted inside the workspace, as the app role.
      expect(await resolveShareLink({ system }, made.token, NOW)).not.toBeNull();
      await openShareLink({ db: c, system }, made.token, NOW);
    } finally {
      await system.close();
    }
    const seen = await inW((tx) => lastActive(tx, W));
    expect(seen).toHaveLength(3);
    expect(seen.every((m) => m.lastActiveAt === null)).toBe(true);
  });
});
