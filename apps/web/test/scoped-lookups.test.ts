// A lookup the whole workspace shares names every brand's values, other brands' campaigns among
// them. Someone held to some brands (ADR 0060) is given only the entries for values their brand's
// own data has, and a count of the rest, on every tab of the Fields page and in the Posts tab.
import { randomUUID } from "node:crypto";
import {
  adCampaignDaily,
  adCampaigns,
  brands,
  connect,
  connections,
  createField,
  createLookup,
  deleteField,
  listBrandLookups,
  memberships,
  setMemberAccess,
  updateLookup,
  users,
  withMember,
  workspaces,
  type Connection,
  type ScopedTx,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listDimensionsTool } from "../lib/mcp/tools.ts";
import { loadLookups } from "../lib/lookups-data.ts";
import { loadPostsTab } from "../lib/social-posts.ts";

const A = randomUUID();
const [acorn, birch] = [randomUUID(), randomUUID()];
const [owner, sam] = [randomUUID(), randomUUID()];
const [acornAds, birchAds] = [randomUUID(), randomUUID()];
const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString().slice(0, 10);

describe.runIf(adminUrl)("a workspace's lookups, to someone held to one brand", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const load = (who: string) =>
    withMember(conn.tenant, who, A, (tx) =>
      loadLookups(tx, acorn, { formatTime: (at) => at.toISOString() }),
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_scoped_lookups");
    conn = connect(db.appUrl, { max: 2 });
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query("select ensure_month_partitions('wh.ad_campaign_daily', $1, $2)", [
      daysAgo(40),
      daysAgo(0),
    ]);
    await admin.end();
    for (const [id, name] of [
      [owner, "Olive"],
      [sam, "Sam"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) =>
        tx.insert(users).values({ id, email: `${name.toLowerCase()}@example.com`, name }),
      );
    }
    await inA(async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "A", slug: "scoped-lookups" });
      await tx.insert(memberships).values([
        { workspaceId: A, userId: owner, role: "owner" },
        { workspaceId: A, userId: sam, role: "member" },
      ]);
      for (const [brand, ads, campaign] of [
        [acorn, acornAds, "acorn_spring"],
        [birch, birchAds, "birch_secret_launch"],
      ] as const) {
        await tx.insert(brands).values({
          workspaceId: A,
          id: brand,
          name: campaign,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values([
          {
            workspaceId: A,
            id: ads,
            brandId: brand,
            provider: "meta-ads",
            externalAccountId: ads,
            name: "ads",
            accountTimeZone: "UTC",
          },
          {
            workspaceId: A,
            id: randomUUID(),
            brandId: brand,
            provider: "instagram",
            externalAccountId: `ig-${campaign}`,
            name: "ig",
          },
        ]);
        await tx.insert(adCampaigns).values({
          workspaceId: A,
          connectionId: ads,
          campaignId: `id-${campaign}`,
          name: campaign,
        });
        await tx.insert(adCampaignDaily).values({
          workspaceId: A,
          connectionId: ads,
          date: daysAgo(30),
          campaignId: `id-${campaign}`,
          sourceTz: "UTC",
          currency: "USD",
          impressions: 10,
          clicks: 1,
          spend: "5",
          runId: randomUUID(),
        });
      }
      const id = await createLookup(
        tx,
        A,
        null,
        {
          key: "campaign_group",
          label: "Campaign group",
          source: "meta-ads",
          dimension: "campaign_name",
          fallback: { kind: "raw" },
        },
        [
          // Matched as the lookup matches: not by case.
          { key: "Acorn_Spring", value: "Spring" },
          { key: "birch_secret_launch", value: "Birch's launch" },
        ],
        owner,
      );
      await updateLookup(
        tx,
        id,
        { label: "Campaign group", fallback: { kind: "raw" } },
        [
          { key: "Acorn_Spring", value: "Spring" },
          { key: "birch_secret_launch", value: "Birch's big launch" },
        ],
        owner,
      );
      for (const [source, key] of [
        ["instagram", "ig_topics"],
        ["tiktok-organic", "birch_only_topics"],
      ] as const) {
        await createLookup(
          tx,
          A,
          null,
          { key, label: key, source, dimension: "post.id", fallback: { kind: "raw" } },
          [],
          owner,
        );
      }
      await createField(tx, A, acorn, {
        key: "grouped",
        label: "Grouped",
        rules: [
          { when: [{ field: "campaign_group", op: "is", value: "Spring" }], then: { value: "y" } },
        ],
        fallback: null,
      });
      await setMemberAccess(tx, sam, { role: "member", brandIds: [acorn] });
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("gives them the entries for their brand's own values, and how many others there are", async () => {
    const data = await load(sam);
    const group = data.lookups.find((l) => l.key === "campaign_group");
    expect(group).toMatchObject({
      entries: [{ key: "Acorn_Spring", value: "Spring" }],
      hiddenEntries: 1,
      // Its log names them too.
      changes: [],
    });
    expect(JSON.stringify(data)).not.toMatch(/birch/i);
    const all = await load(owner);
    const full = all.lookups.find((l) => l.key === "campaign_group");
    expect(full?.entries).toHaveLength(2);
    expect(full?.hiddenEntries).toBe(0);
    expect(full?.changes).toHaveLength(2);
  });

  it("gives them all of a lookup of their brand's own", async () => {
    await inA(async (tx) => {
      await createLookup(
        tx,
        A,
        acorn,
        {
          key: "own_names",
          label: "Own",
          source: "meta-ads",
          dimension: "campaign_name",
          fallback: { kind: "raw" },
        },
        [{ key: "not_run_yet", value: "Next year" }],
        owner,
      );
    });
    const own = (await load(sam)).lookups.find((l) => l.key === "own_names");
    expect(own).toMatchObject({ hiddenEntries: 0, entries: [{ key: "not_run_yet" }] });
  });

  it("tells the assistant's tool how many entries, never which", async () => {
    const answer = await listDimensionsTool(
      { db: conn },
      { workspaceId: A, memberId: sam, brandId: null, targets: "internal" },
      { brand_id: acorn },
    );
    expect(answer.ok).toBe(true);
    expect(JSON.stringify(answer)).toContain("campaign_group");
    expect(JSON.stringify(answer)).not.toMatch(/birch_secret|big launch/i);
  });

  it("offers the Posts tab only lookups on the brand's own sources", async () => {
    const offered = await inA((tx) => listBrandLookups(tx, acorn));
    expect(offered.map((l) => l.key)).toContain("birch_only_topics");
    const tab = await withMember(conn.tenant, sam, A, (tx) =>
      loadPostsTab(tx, acorn, {}, NOW, "internal"),
    );
    expect(tab?.fields.map((f) => f.key)).toEqual(["ig_topics"]);
    // A client gets none of what the workspace shares, asked for by name or not.
    await inA((tx) => setMemberAccess(tx, sam, { role: "client", brandIds: [acorn] }));
    try {
      const theirs = await withMember(
        conn.tenant,
        sam,
        A,
        (tx) => loadPostsTab(tx, acorn, { field: "ig_topics" }, NOW, "shared"),
        { clients: "read" },
      );
      expect(theirs).toMatchObject({ fields: [], field: null });
    } finally {
      await inA((tx) => setMemberAccess(tx, sam, { role: "member", brandIds: [acorn] }));
    }
  });

  it("loads the Posts tab when the field it sorts by is deleted meanwhile", async () => {
    const id = await inA((tx) =>
      createField(tx, A, acorn, {
        key: "a_short_lived_field",
        label: "A short-lived field",
        rules: [
          { when: [{ field: "post.format", op: "is", value: "short" }], then: { value: "Shorts" } },
        ],
        fallback: { value: "Other" },
      }),
    );
    let deleted: Promise<boolean> | undefined;
    const tab = await inA((tx) => {
      const query = {
        field: "a_short_lived_field",
        // Read once the fields are listed and before anything is queried by them.
        get metric() {
          deleted ??= deleteField(tx, id);
          return undefined;
        },
      };
      return loadPostsTab(tx, acorn, query, NOW, "internal");
    });
    expect(await deleted).toBe(true);
    expect(tab?.fields.map((f) => f.key)).toEqual(["ig_topics"]);
    expect(tab?.field?.key).toBe("ig_topics");
  });
});
