// The Fields page's lookups against a real database (ADR 0043, Decision 7): each lookup with its
// entries, who made and changed it, its change log in words and the fields that read it; the
// sources and dimensions a new lookup can name; and nothing of another workspace's.
import { randomUUID } from "node:crypto";
import {
  brands,
  connect,
  connections,
  createField,
  createLookup,
  memberships,
  updateLookup,
  users,
  workspaces,
  type Connection,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLookups, lookupSources } from "../lib/lookups-data.ts";

const A = randomUUID();
const B = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const user = randomUUID();
const formatTime = (at: Date) => at.toISOString().slice(0, 10);

describe.runIf(adminUrl)("loadLookups", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;

  beforeEach(() => void vi.stubEnv("BACKCAST_LOOKUP_TABLES", "on"));
  afterEach(() => void vi.unstubAllEnvs());

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_lookups_data");
    conn = connect(db.appUrl, { max: 2 });
    await conn.tenant.withUser(user, (tx) =>
      tx.insert(users).values({ id: user, email: "a@example.com", name: "Avery" }),
    );
    for (const [ws, brand, providers] of [
      [A, brandA, ["ga4", "meta-ads"]],
      [B, brandB, ["shopify"]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx
          .insert(workspaces)
          .values({ id: ws, name: ws.slice(0, 8), slug: `w${ws.slice(0, 8)}` });
        if (ws === A)
          await tx.insert(memberships).values({ workspaceId: ws, userId: user, role: "admin" });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: "brand",
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        await tx.insert(connections).values(
          providers.map((provider) => ({
            workspaceId: ws,
            id: randomUUID(),
            brandId: brand,
            provider,
            externalAccountId: provider,
            name: provider,
          })),
        );
      });
    }
    // Made and edited in two transactions, so the change log has an order: now() is per transaction.
    const id = await conn.tenant.withWorkspace(A, (tx) =>
      createLookup(
        tx,
        A,
        brandA,
        {
          key: "form_name",
          label: "Form name",
          source: "ga4",
          dimension: "web.event_name",
          fallback: { kind: "raw" },
        },
        [{ key: "frm_1", value: "Contact" }],
        user,
      ),
    );
    await conn.tenant.withWorkspace(A, async (tx) => {
      await updateLookup(
        tx,
        id,
        { label: "Form name", fallback: { kind: "raw" } },
        [
          { key: "frm_1", value: "Contact" },
          { key: "frm_2", value: "Quote" },
        ],
        user,
      );
      await createField(tx, A, brandA, {
        key: "lead_form",
        label: "Lead form",
        rules: [
          {
            when: [{ field: "form_name", op: "is", value: "Contact" }],
            then: { value: "Yes" },
          },
        ],
        fallback: null,
      });
    });
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await db?.drop();
  });

  it("reads each lookup with its entries, people, change log and readers", async () => {
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadLookups(tx, brandA, { formatTime }),
    );
    expect(data.lookups).toHaveLength(1);
    const [lookup] = data.lookups;
    expect(lookup).toMatchObject({
      key: "form_name",
      sourceName: "Google Analytics 4",
      dimension: "web.event_name",
      entries: [
        { key: "frm_1", value: "Contact" },
        { key: "frm_2", value: "Quote" },
      ],
      archived: false,
      madeBy: "Avery",
      readers: ["the field “Lead form”"],
    });
    expect(lookup?.changes.map((c) => c.lines)).toEqual([
      ["Added 1 entry (frm_2 → Quote)."],
      ["Made with 1 entry."],
    ]);
    // The edit can be undone; the making can't.
    expect(lookup?.changes.map((c) => c.undoable)).toEqual([true, false]);
    expect(lookup).toMatchObject({ template: false, overridesTemplate: false });
  });

  it("shows a workspace lookup the brand inherits, and marks the brand's own that overrides one", async () => {
    await conn.tenant.withWorkspace(A, async (tx) => {
      for (const key of ["utm_inherited", "form_name"]) {
        await createLookup(
          tx,
          A,
          null,
          {
            key,
            label: key,
            source: "ga4",
            dimension: "web.source",
            fallback: { kind: "raw" },
          },
          [],
          user,
        );
      }
      // On a source the brand doesn't have: not shown.
      await createLookup(
        tx,
        A,
        null,
        {
          key: "shop_utm",
          label: "Shop UTM",
          source: "shopify",
          dimension: "order.utm_source",
          fallback: { kind: "raw" },
        },
        [],
        user,
      );
    });
    const data = await conn.tenant.withWorkspace(A, (tx) =>
      loadLookups(tx, brandA, { formatTime }),
    );
    expect(data.lookups.map((l) => [l.key, l.template, l.overridesTemplate])).toEqual([
      ["form_name", false, true],
      ["utm_inherited", true, false],
    ]);
    expect(data.lookups[1]?.changes.every((c) => !c.undoable)).toBe(true);
  });

  it("offers the brand's sources with the dimensions they carry, campaigns for ad platforms", async () => {
    const sources = await conn.tenant.withWorkspace(A, (tx) => lookupSources(tx, brandA));
    expect(sources.map((s) => s.source)).toEqual(["ga4", "meta-ads"]);
    const meta = sources.find((s) => s.source === "meta-ads");
    expect(meta?.dimensions.map((d) => d.key)).toEqual(
      expect.arrayContaining(["campaign_name", "campaign_id"]),
    );
    const ga4 = sources.find((s) => s.source === "ga4");
    expect(ga4?.dimensions.map((d) => d.key)).toContain("web.event_name");
    expect(ga4?.dimensions.map((d) => d.key)).not.toContain("campaign_name");
  });

  it("keeps another workspace's lookups and sources out", async () => {
    const data = await conn.tenant.withWorkspace(B, (tx) =>
      loadLookups(tx, brandA, { formatTime }),
    );
    expect(data.lookups).toEqual([]);
    expect(data.sources).toEqual([]);
    const own = await conn.tenant.withWorkspace(B, (tx) => loadLookups(tx, brandB, { formatTime }));
    expect(own.lookups).toEqual([]);
    expect(own.sources.map((s) => s.source)).toEqual(["shopify"]);
  });
});
