// Published reports and share links for plugins (CR-24, ADR 0059, migration 0120): a plugin sees
// published reports in the workspace it names and nowhere else, its links are the same links
// people make, only the plugin that made one can revoke it, and people always can.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  auditGate,
  connect,
  createReport,
  envMasterKeyring,
  getReport,
  listShareLinks,
  memberAccess,
  pluginShareLinkServices,
  publishedReports,
  publishReport,
  removeMember,
  revokeReportLinks,
  revokeShareLink,
  saveReport,
  setMemberAccess,
  shareLinkToken,
  systemDatabase,
  Vault,
  type Connection,
  type PluginShareLinkDeps,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const definition = (tabs: string[]) => ({
  version: 1 as const,
  controls: [
    { id: "range", type: "date_range" as const, default: "last_month" as const, interactive: true },
    { id: "compare", type: "compare" as const, default: "none" as const, interactive: true },
  ],
  tabs: tabs.map((name, i) => ({
    id: `t${i}`,
    name,
    modules: [{ id: `m${i}`, type: "text" as const, body: "Hello." }],
  })),
});

describe.runIf(adminUrl)("published reports and share links for plugins", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let c: Connection;
  let system: SystemDatabase;
  const vault = new Vault(
    envMasterKeyring({ NODE_ENV: "test", BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
  );
  const A = randomUUID();
  const B = randomUUID();
  const brandA = randomUUID();
  const archived = randomUUID();
  const brandB = randomUUID();
  const owner = randomUUID();
  const NOW = new Date("2026-12-15T17:00:00Z");
  let published = "";
  let draft = "";
  let onArchived = "";
  let inB = "";

  const links = (plugin = "@example/host", over: Partial<PluginShareLinkDeps> = {}) =>
    pluginShareLinkServices(
      {
        tenant: c.tenant,
        vault: () => vault,
        system: () => system,
        env: { BACKCAST_BASE_URL: "https://backcast.example.com" },
        now: () => NOW,
        audit: async () => null,
        ...over,
      },
      plugin,
    );
  const tokenOf = (path: string) => path.slice("/r/".length);

  const report = async (ws: string, brand: string, name: string, publish: boolean) => {
    const made = await c.tenant.withWorkspace(ws, (tx) =>
      createReport(tx, {
        brandId: brand,
        name,
        definition: definition(["Summary", "Paid media"]),
        userId: owner,
      }),
    );
    if (publish) {
      await c.tenant.withWorkspace(ws, (tx) =>
        publishReport(tx, { brandId: brand, id: made.id, loadedAt: made.updatedAt, userId: owner }),
      );
    }
    return made.id;
  };

  beforeAll(async () => {
    db = await migratedDatabase("backcast_plugin_shares");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    c = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'plugin-a'), ($2, 'B', 'plugin-b')",
      [A, B],
    );
    await admin.query("insert into users (id, email) values ($1, 'owner@example.com')", [owner]);
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $3, 'owner'), ($2, $3, 'owner')`,
      [A, B, owner],
    );
    await admin.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency, archived_at)
       values ($1, $2, 'Harbor Tea', 'UTC', 'USD', null), ($1, $3, 'Old brand', 'UTC', 'USD', now()),
              ($4, $5, 'Other', 'UTC', 'USD', null)`,
      [A, brandA, archived, B, brandB],
    );
    published = await report(A, brandA, "Monthly review", true);
    draft = await report(A, brandA, "Not ready", false);
    inB = await report(B, brandB, "Theirs", true);
    // Made while its brand was active.
    await admin.query("update brands set archived_at = null where id = $1", [archived]);
    onArchived = await report(A, archived, "Old report", true);
    await admin.query("update brands set archived_at = now() where id = $1", [archived]);
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await c?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    await admin.query("delete from share_links");
    await admin.query("delete from audit_events");
    await admin.query(
      "update workspaces set deletion_requested_at = null, delete_after = null, deletion_origin = null",
    );
  });

  it("lists a workspace's published reports, as published, and nobody else's", async () => {
    // The draft renames the report and drops a page; the published version keeps both.
    await c.tenant.withWorkspace(A, async (tx) => {
      const report = await getReport(tx, brandA, published);
      if (!report) throw new Error("no report");
      await saveReport(tx, {
        brandId: brandA,
        id: published,
        loadedAt: report.updatedAt,
        name: "Renamed in the draft",
        definition: definition(["Only page"]),
        userId: owner,
      });
    });
    const list = await publishedReports(c.tenant, A);
    expect(list).toEqual([
      {
        reportId: published,
        brandId: brandA,
        brandName: "Harbor Tea",
        name: "Monthly review",
        tabs: [
          { id: "t0", name: "Summary" },
          { id: "t1", name: "Paid media" },
        ],
        version: 1,
        publishedAt: expect.any(Date) as Date,
      },
    ]);
    expect(await publishedReports(c.tenant, A, brandA)).toHaveLength(1);
    // Another workspace's brand, an archived one, and ids that aren't ids.
    expect(await publishedReports(c.tenant, A, brandB)).toEqual([]);
    expect(await publishedReports(c.tenant, A, archived)).toEqual([]);
    expect(await publishedReports(c.tenant, A, "x")).toEqual([]);
    expect(await publishedReports(c.tenant, randomUUID())).toEqual([]);
    await expect(publishedReports(c.tenant, "x")).rejects.toThrow(/UUID/);
  });

  it("puts a link on the workspace's custom domain, when it has one", async () => {
    const create = (originFor: PluginShareLinkDeps["originFor"] & object) =>
      links(undefined, { originFor }).create({
        workspaceId: A,
        reportId: published,
        label: "On a domain",
      });
    const there = await create(async (id) => (id === A ? "https://reports.agency.example" : null));
    expect(there.url).toBe(`https://reports.agency.example${there.path}`);
    const usual = await create(async () => null);
    expect(usual.url).toBe(`https://backcast.example.com${usual.path}`);
    for (const made of [there, usual]) await links().revoke(made.linkId);
    await admin.query("delete from share_links where label = 'On a domain'");
  });

  it("makes a link that opens, listed with the plugin that made it", async () => {
    const made = await links().create({
      workspaceId: A,
      reportId: published,
      label: "  December \n report ",
      expiresAt: new Date("2027-01-31T00:00:00Z"),
    });
    expect(made.url).toBe(`https://backcast.example.com${made.path}`);
    expect(made.path.startsWith(`/r/${made.linkId}_`)).toBe(true);
    expect(await system.shareLinkByToken(tokenOf(made.path), NOW)).toEqual({
      workspaceId: A,
      linkId: made.linkId,
      workspaceSlug: "plugin-a",
      brandId: brandA,
      view: { kind: "saved_report", id: published, controls: {} },
    });
    const [row] = await c.tenant.withWorkspace(A, (tx) =>
      listShareLinks(tx, A, brandA, "saved_report", published),
    );
    expect(row).toMatchObject({
      linkId: made.linkId,
      label: "December report",
      createdBy: null,
      plugin: "@example/host",
      expiresAt: new Date("2027-01-31T00:00:00Z"),
      revokedAt: null,
    });
    // The team can copy it again, as any link.
    expect(await c.tenant.withWorkspace(A, (tx) => shareLinkToken(tx, vault, A, made.linkId))).toBe(
      tokenOf(made.path),
    );
  });

  it("refuses a report that can't be shared, in words that say why", async () => {
    const make = (over: object) =>
      links().create({ workspaceId: A, reportId: published, label: "L", ...over });
    await expect(make({ reportId: draft })).rejects.toThrow(/published before/);
    await expect(make({ reportId: onArchived })).rejects.toThrow(/no report/);
    // Another workspace's report is no report at all.
    await expect(make({ reportId: inB })).rejects.toThrow(/no report/);
    await expect(make({ workspaceId: randomUUID() })).rejects.toThrow(/no workspace/);
    await expect(make({ reportId: "x" })).rejects.toThrow(/reportId/);
    await expect(make({ label: " " })).rejects.toThrow(/label/);
    await expect(make({ label: "x".repeat(81) })).rejects.toThrow(/label/);
    await expect(make({ expiresAt: new Date("2026-12-01") })).rejects.toThrow(/expire/);
    await expect(make({ expiresAt: new Date(NaN) })).rejects.toThrow(/expiresAt/);
    expect((await admin.query("select 1 from share_links")).rowCount).toBe(0);
  });

  it("revokes only its own links", async () => {
    const mine = await links().create({ workspaceId: A, reportId: published, label: "Mine" });
    expect(await links("@example/other").revoke(mine.linkId)).toBe(false);
    expect(await system.shareLinkByToken(tokenOf(mine.path), NOW)).not.toBeNull();
    expect(await links().revoke(mine.linkId)).toBe(true);
    expect(await system.shareLinkByToken(tokenOf(mine.path), NOW)).toBeNull();
    expect(await links().revoke(mine.linkId)).toBe(false);

    // A member's link, even with the plugin's name for a label, isn't the plugin's.
    await admin.query(
      `insert into share_links (workspace_id, link_id, brand_id, view_kind, view_id, label, secret_hash, token_sealed, created_by)
       values ($1, 'aaaaaaaaaaaaaaaa', $2, 'saved_report', $3, '@example/host', $4, 'x', $5)`,
      [A, brandA, published, "0".repeat(64), owner],
    );
    expect(await links().revoke("aaaaaaaaaaaaaaaa")).toBe(false);
    expect(await links().revoke("' or true --")).toBe(false);
  });

  it("is revoked by the team, and by deleting its report, and outlives any member", async () => {
    const make = () => links().create({ workspaceId: A, reportId: published, label: "L" });
    const open = async (l: { path: string }) =>
      (await system.shareLinkByToken(tokenOf(l.path), NOW)) !== null;
    const one = await make();
    expect(
      await c.tenant.withWorkspace(A, (tx) => revokeShareLink(tx, A, one.linkId, { now: NOW })),
    ).toBe(true);
    expect(await open(one)).toBe(false);

    const leaver = randomUUID();
    await admin.query("insert into users (id, email) values ($1, 'leaver@example.com')", [leaver]);
    await admin.query(
      "insert into memberships (workspace_id, user_id, role) values ($1, $2, 'admin')",
      [A, leaver],
    );
    const two = await make();
    // Nor is it counted as anyone's, or ended by holding them to no brands (ADR 0060).
    await c.tenant.withWorkspace(A, async (tx) => {
      expect((await memberAccess(tx, NOW)).size).toBe(0);
      expect(await setMemberAccess(tx, leaver, { role: "member", brandIds: [] })).toMatchObject({
        shareLinks: 0,
      });
    });
    expect(await open(two)).toBe(true);
    await c.tenant.withWorkspace(A, (tx) => removeMember(tx, leaver));
    expect(await open(two)).toBe(true);
    await c.tenant.withWorkspace(A, (tx) => revokeReportLinks(tx, A, published));
    expect(await open(two)).toBe(false);
  });

  it("makes none in a session, a read-only workspace or one being deleted, and still revokes", async () => {
    const request = { workspaceId: A, reportId: published, label: "L" };
    const made = await links().create(request);
    const asked: unknown[] = [];
    const readOnly = links("@example/host", {
      readOnly: async (w) => {
        asked.push(w);
        return true;
      },
    });
    await expect(readOnly.create(request)).rejects.toThrow(/read only/);
    expect(asked).toEqual([{ id: A, name: "A", slug: "plugin-a" }]);
    const inSession = links("@example/host", { operating: async () => true });
    await expect(inSession.create(request)).rejects.toThrow(/session/);
    await expect(inSession.revoke(made.linkId)).rejects.toThrow(/session/);

    await admin.query(
      "update workspaces set deletion_requested_at = now(), delete_after = now() + interval '7 days', deletion_origin = 'host'",
    );
    await expect(links().create(request)).rejects.toThrow(/deletion/);
    expect(await system.shareLinkByToken(tokenOf(made.path), NOW)).toBeNull();
    expect((await admin.query("select 1 from share_links")).rowCount).toBe(1);
    expect(await readOnly.revoke(made.linkId)).toBe(true);
  });

  describe("in the audit log", () => {
    /** The gate a process builds from the host's hook, as the web app and the worker do. */
    const gate = (ask: () => Promise<boolean>) =>
      auditGate({ ask, onError: () => undefined, tenant: () => c.tenant }).system;
    const events = async () =>
      (
        await admin.query(
          `select action, actor_kind, actor_user_id, target_type, target_id, target_label, summary
           from audit_events where workspace_id = $1 order by at, id`,
          [A],
        )
      ).rows;
    const request = () => ({ workspaceId: A, reportId: published, label: "December" });

    it("records making and revoking one, by the system, when the log is on", async () => {
      const logged = links("@example/host", { audit: gate(async () => true) });
      const made = await logged.create(request());
      expect(await logged.revoke(made.linkId)).toBe(true);
      // Already stopped, or another plugin's: nothing changed, so nothing is said.
      expect(await logged.revoke(made.linkId)).toBe(false);
      const target = {
        actor_kind: "system",
        actor_user_id: null,
        target_type: "share_link",
        target_id: made.linkId,
        target_label: "December",
      };
      expect(await events()).toEqual([
        { ...target, action: "share_link.created", summary: "Made a share link." },
        { ...target, action: "share_link.revoked", summary: "Revoked a share link." },
      ]);
      // The secret, after the 16-character id and "_", is in none of it.
      expect(JSON.stringify(await events())).not.toContain(tokenOf(made.path).slice(17));
    });

    it("records nothing when the log is off", async () => {
      for (const audit of [gate(async () => false), async () => null]) {
        const quiet = links("@example/host", { audit });
        expect(await quiet.revoke((await quiet.create(request())).linkId)).toBe(true);
      }
      expect(await events()).toEqual([]);
    });

    it("records nothing for a link that wasn't made, and makes none it can't record", async () => {
      const logged = links("@example/host", { audit: gate(async () => true) });
      await expect(logged.create({ ...request(), reportId: draft })).rejects.toThrow(/published/);
      expect(await events()).toEqual([]);
      const made = await logged.create(request());
      await admin.query("delete from audit_events");
      await admin.query("revoke insert on audit_events from backcast_app");
      // The grant is by column.
      const { rows } = await admin.query(
        `select string_agg(column_name, ', ') as names from information_schema.column_privileges
         where table_name = 'audit_events' and grantee = 'backcast_app' and privilege_type = 'INSERT'`,
      );
      const names = rows[0]?.names as string | null;
      if (names) await admin.query(`revoke insert (${names}) on audit_events from backcast_app`);
      try {
        await expect(logged.create(request())).rejects.toThrow();
        await expect(logged.revoke(made.linkId)).rejects.toThrow();
        const kept = await admin.query("select link_id, revoked_at from share_links");
        expect(kept.rows).toEqual([{ link_id: made.linkId, revoked_at: null }]);
      } finally {
        await admin.query(
          `grant insert ${names ? `(${names})` : ""} on audit_events to backcast_app`,
        );
      }
    });

    it("still makes and records one when the host can't answer", async () => {
      const logged = links("@example/host", {
        audit: gate(async () => {
          throw new Error("down");
        }),
      });
      await logged.create(request());
      expect(await events()).toHaveLength(1);
    });
  });

  it("holds a link to one maker, and goes with its workspace", async () => {
    await links().create({ workspaceId: A, reportId: published, label: "L" });
    await expect(admin.query("update share_links set created_by = $1", [owner])).rejects.toThrow(
      /share_links_one_maker/,
    );
    // Another workspace sees nothing of it.
    expect(
      await c.tenant.withWorkspace(B, (tx) => listShareLinks(tx, A, brandA, "saved_report")),
    ).toEqual([]);
    const gone = randomUUID();
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'G', 'plugin-gone')", [
      gone,
    ]);
    await admin.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
       values ($1, $1, 'b', 'UTC', 'USD')`,
      [gone],
    );
    await admin.query(
      `insert into share_links (workspace_id, link_id, brand_id, view_kind, view_id, secret_hash, token_sealed, plugin)
       values ($1, 'bbbbbbbbbbbbbbbb', $1, 'saved_report', $1, $2, 'x', '@example/host')`,
      [gone, "0".repeat(64)],
    );
    await admin.query("delete from workspaces where id = $1", [gone]);
    expect(
      (await admin.query("select 1 from share_links where workspace_id = $1", [gone])).rowCount,
    ).toBe(0);
  });
});
