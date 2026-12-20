// MCP drafts (ADR 0037): only a key made with Can draft gets draft_custom_metric, it drafts for
// the member who made the key and only while they could accept it, every number in its text is
// flagged, and nothing but the draft is stored. A read-only workspace drafts nothing.
import { randomUUID } from "node:crypto";
import {
  ApiError,
  DraftCustomMetricOutput,
  DraftFieldChangeOutput,
  DraftFieldOutput,
  DraftLookupOutput,
  DraftTargetOutput,
} from "@backcast/core";
import {
  adCampaignDaily,
  brands,
  connect,
  connections,
  createApiKey,
  createField,
  getAiDraft,
  listCustomMetrics,
  listBrandFields,
  listLookups,
  memberships,
  systemDatabase,
  turnOnMcp,
  users,
  withMember,
  workspaces,
  type Connection,
  type SystemDatabase,
} from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { createEngagement, listTargets } from "@backcast/goals";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { handleMcp } from "../lib/mcp/handler.ts";
import { draftUrl } from "../lib/mcp/server.ts";

vi.mock("server-only", () => ({}));

const A = randomUUID();
const brand = randomUUID();
const ana = randomUUID(); // owner
const ben = randomUUID(); // member
const connection = randomUUID();
const now = () => new Date("2026-03-20T12:00:00Z");

const cpc = {
  key: "google_cpc",
  label: "Google cost per click",
  unit: "currency",
  direction: "down",
  definition: {
    kind: "calculated",
    op: "divide",
    left: { kind: "metric", key: "spend@google-ads" },
    right: { kind: "metric", key: "clicks@google-ads" },
  },
};

describe.runIf(adminUrl)("MCP drafts", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let system: SystemDatabase;
  let readOnly = false;
  const keys = { drafts: "", reads: "", member: "" };
  const deps = () => ({
    db: conn,
    system,
    now,
    readOnly: () => Promise.resolve(readOnly),
    defer: (task: () => Promise<void>) => void task(),
  });
  const clients: Client[] = [];
  async function client(key: string): Promise<Client> {
    const c = new Client({ name: "test", version: "1.0.0" });
    await c.connect(
      new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
        fetch: (input, init) => handleMcp(new Request(input, init), deps()),
        requestInit: { headers: { authorization: `Bearer ${key}` } },
      }),
    );
    clients.push(c);
    return c;
  }
  const draft = (c: Client, args: object) =>
    c.callTool({ name: "draft_custom_metric", arguments: args as Record<string, unknown> });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_web_mcp_drafts");
    conn = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query(
      "select ensure_month_partitions('wh.ad_campaign_daily'::regclass, '2026-03-01', '2026-03-31')",
    );
    await admin.end();
    for (const [id, email] of [
      [ana, "ana@example.com"],
      [ben, "ben@example.com"],
    ] as const) {
      await conn.tenant.withUser(id, (tx) => tx.insert(users).values({ id, email }));
    }
    await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(workspaces).values({ id: A, name: "w", slug: "mcpdrafts" });
      await tx.insert(memberships).values([
        { workspaceId: A, userId: ana, role: "owner" },
        { workspaceId: A, userId: ben, role: "member" },
      ]);
      await tx.insert(brands).values({
        workspaceId: A,
        id: brand,
        name: "Acme",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      });
      await tx.insert(connections).values({
        workspaceId: A,
        id: connection,
        brandId: brand,
        provider: "google-ads",
        externalAccountId: "1",
        name: "Google",
      });
      await tx.insert(adCampaignDaily).values({
        workspaceId: A,
        connectionId: connection,
        date: "2026-03-10",
        campaignId: "c1",
        sourceTz: "UTC",
        currency: "USD",
        impressions: 1000,
        clicks: 10,
        spend: "100.50",
        runId: randomUUID(),
      });
      keys.drafts = (
        await turnOnMcp(tx, A, { brandId: null, createdBy: ana, canDraft: true })
      ).token;
      keys.reads = (
        await createApiKey(tx, A, { name: "reads", brandId: null, createdBy: ana })
      ).token;
      keys.member = (
        await createApiKey(tx, A, { name: "ben", brandId: null, createdBy: ben, canDraft: true })
      ).token;
    });
  }, 120_000);

  afterAll(async () => {
    for (const c of clients) await c.close();
    await system?.close();
    await conn?.close();
    await db?.drop();
  });

  it("offers draft_custom_metric only to a key made with Can draft, marked as not read only", async () => {
    const reads = (await (await client(keys.reads)).listTools()).tools.map((t) => t.name);
    expect(reads).not.toContain("draft_custom_metric");
    expect(reads).not.toContain("draft_lookup");
    expect(reads).toContain("list_metric_templates");
    const { tools } = await (await client(keys.drafts)).listTools();
    expect(reads).not.toContain("draft_target");
    expect(reads).not.toContain("draft_field");
    expect(reads).not.toContain("draft_field_change");
    for (const name of [
      "draft_custom_metric",
      "draft_lookup",
      "draft_target",
      "draft_field",
      "draft_field_change",
    ]) {
      const tool = tools.find((t) => t.name === name);
      expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    }
  });

  it("drafts a target for the key's maker, flags every number in its summary, and adds nothing", async () => {
    const engagementId = await withMember(conn.tenant, ana, A, (tx) =>
      createEngagement(tx, { workspaceId: A, brandId: brand, name: "Spring" }),
    );
    const target = {
      brand_id: brand,
      summary: "Keeps Google's spend under 900 a month.",
      engagement_id: engagementId,
      metric: "spend@google-ads",
      rule: "stay_below",
      period: "month",
      value: "900",
      valid_from: "2026-04-01",
    };
    const res = await (
      await client(keys.drafts)
    ).callTool({ name: "draft_target", arguments: target });
    expect(res.isError ?? false, JSON.stringify(res.structuredContent)).toBe(false);
    const out = DraftTargetOutput.parse(res.structuredContent);
    expect(out).toMatchObject({ engagement_id: engagementId, visibility: "internal", flagged: 1 });
    expect(out.url).toBe(
      draftUrl("mcpdrafts", brand, { id: out.draft_id, kind: "target", engagementId }),
    );
    expect(out.url).toMatch(new RegExp(`/engagements/${engagementId}\\?draft=.*#targets$`));
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, out.draft_id, now()),
    );
    expect(stored).toMatchObject({ source: "mcp", kind: "target", status: "open" });
    expect(
      await withMember(conn.tenant, ana, A, (tx) =>
        listTargets(tx, brand, { reader: "internal", day: "2026-04-01" }),
      ),
    ).toEqual([]);
    // A member's key is refused: only owners and admins set targets.
    const member = await (
      await client(keys.member)
    ).callTool({ name: "draft_target", arguments: target });
    expect(ApiError.parse(member.structuredContent).error.code).toBe("forbidden");
  });

  it("drafts a lookup for the key's maker, flags every number in its names, and makes nothing", async () => {
    const res = await (
      await client(keys.drafts)
    ).callTool({
      name: "draft_lookup",
      arguments: {
        brand_id: brand,
        summary: "Names the brand's campaign.",
        key: "campaign_names",
        label: "Campaign names",
        source: "google-ads",
        dimension: "campaign_name",
        entries: [{ key: "c1", value: "Spring sale 2026" }],
      },
    });
    expect(res.isError ?? false, JSON.stringify(res.structuredContent)).toBe(false);
    const out = DraftLookupOutput.parse(res.structuredContent);
    expect(out).toMatchObject({ key: "campaign_names", named: 1, flagged: 1 });
    expect(out.url).toBe(draftUrl("mcpdrafts", brand, { id: out.draft_id, kind: "lookup" }));
    expect(out.url).toMatch(/#lookups$/);
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, out.draft_id, now()),
    );
    expect(stored).toMatchObject({ source: "mcp", kind: "lookup", status: "open" });
    expect(stored?.checks.flagged).toMatchObject([{ field: "entries.0", text: "2026" }]);
    expect(await conn.tenant.withWorkspace(A, (tx) => listLookups(tx, brand))).toEqual([]);
    // A member's key, and a read-only workspace, are refused as for a metric.
    const member = await (
      await client(keys.member)
    ).callTool({
      name: "draft_lookup",
      arguments: {
        brand_id: brand,
        summary: "x",
        lookup: "x",
        entries: [{ key: "a", value: "A" }],
      },
    });
    expect(ApiError.parse(member.structuredContent).error.code).toBe("forbidden");
  });

  it("drafts a field and a change to one for the key's maker, flags every new number, and changes nothing", async () => {
    const rule = (value: string, then: string) => ({
      when: [{ field: "campaign_name", op: "contains" as const, value }],
      then: { value: then },
    });
    const res = await (
      await client(keys.drafts)
    ).callTool({
      name: "draft_field",
      arguments: {
        brand_id: brand,
        summary: "Sorts the campaigns by season.",
        key: "season",
        label: "Season",
        rules: [rule("spring", "Spring 2026")],
      },
    });
    expect(res.isError ?? false, JSON.stringify(res.structuredContent)).toBe(false);
    const out = DraftFieldOutput.parse(res.structuredContent);
    expect(out).toMatchObject({ key: "season", rules: 1, flagged: 1 });
    expect(out.url).toBe(draftUrl("mcpdrafts", brand, { id: out.draft_id, kind: "field" }));
    expect(out.url).toMatch(/\/fields\?draft=.*#field-draft$/);
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, out.draft_id, now()),
    );
    expect(stored).toMatchObject({ source: "mcp", kind: "field", status: "open" });
    expect(stored?.checks.flagged).toMatchObject([{ field: "rules.0", text: "2026" }]);
    expect(await withMember(conn.tenant, ana, A, (tx) => listBrandFields(tx, brand))).toEqual([]);

    await withMember(conn.tenant, ana, A, (tx) =>
      createField(tx, A, brand, {
        key: "channel",
        label: "Channel",
        rules: [rule("brand", "Brand")],
        fallback: null,
      }),
    );
    const change = await (
      await client(keys.drafts)
    ).callTool({
      name: "draft_field_change",
      arguments: {
        brand_id: brand,
        summary: "Names what no rule catches.",
        field: "channel",
        fallback: { value: "Other" },
      },
    });
    expect(change.isError ?? false, JSON.stringify(change.structuredContent)).toBe(false);
    const changed = DraftFieldChangeOutput.parse(change.structuredContent);
    expect(changed).toMatchObject({ key: "channel", label: "Channel", rules: 1, flagged: 0 });
    expect(changed.url).toMatch(/#field-draft$/);
    const field = (await withMember(conn.tenant, ana, A, (tx) => listBrandFields(tx, brand)))[0];
    expect(field?.fallback).toBeNull();
    // A member's key is refused: only owners and admins change fields.
    const member = await (
      await client(keys.member)
    ).callTool({
      name: "draft_field_change",
      arguments: { brand_id: brand, summary: "x", field: "channel", label: "x" },
    });
    expect(ApiError.parse(member.structuredContent).error.code).toBe("forbidden");
  });

  it("drafts for the key's maker, flags every number, and adds nothing", async () => {
    const res = await draft(await client(keys.drafts), {
      brand_id: brand,
      summary: "Spend over clicks: about $10.05 a click.",
      ...cpc,
    });
    expect(res.isError ?? false, JSON.stringify(res.structuredContent)).toBe(false);
    const out = DraftCustomMetricOutput.parse(res.structuredContent);
    expect(out).toMatchObject({ key: "google_cpc", flagged: 1, sources: ["google-ads"] });
    expect(out.url).toBe(draftUrl("mcpdrafts", brand, { id: out.draft_id, kind: "custom_metric" }));
    const stored = await conn.tenant.withWorkspaceUser(A, ana, (tx) =>
      getAiDraft(tx, out.draft_id, now()),
    );
    expect(stored).toMatchObject({ source: "mcp", status: "open", payload: cpc });
    expect(stored?.checks.flagged.map((f) => f.text)).toEqual(["$10.05"]);
    expect(await conn.tenant.withWorkspace(A, (tx) => listCustomMetrics(tx, brand))).toEqual([]);
  });

  it("refuses a key whose maker can't build custom metrics, and a read-only workspace", async () => {
    const member = await draft(await client(keys.member), {
      brand_id: brand,
      summary: "x",
      ...cpc,
    });
    expect(member.isError).toBe(true);
    expect(ApiError.parse(member.structuredContent).error.code).toBe("forbidden");
    readOnly = true;
    try {
      const locked = await draft(await client(keys.drafts), {
        brand_id: brand,
        summary: "x",
        ...cpc,
      });
      expect(ApiError.parse(locked.structuredContent).error).toMatchObject({
        code: "forbidden",
        message: expect.stringMatching(/read only/),
      });
    } finally {
      readOnly = false;
    }
  });

  it("stops drafting once the key's maker leaves", async () => {
    const cy = randomUUID();
    await conn.tenant.withUser(cy, (tx) =>
      tx.insert(users).values({ id: cy, email: "cy@example.com" }),
    );
    const token = await conn.tenant.withWorkspace(A, async (tx) => {
      await tx.insert(memberships).values({ workspaceId: A, userId: cy, role: "admin" });
      return (
        await createApiKey(tx, A, { name: "cy", brandId: null, createdBy: cy, canDraft: true })
      ).token;
    });
    const names = async () => (await (await client(token)).listTools()).tools.map((t) => t.name);
    expect(await names()).toContain("draft_custom_metric");
    // Leaving sets the key's maker to null: the key still reads, and drafts for nobody.
    const admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    await admin.query("delete from memberships where workspace_id = $1 and user_id = $2", [A, cy]);
    await admin.end();
    expect(await names()).not.toContain("draft_custom_metric");
  });
});
