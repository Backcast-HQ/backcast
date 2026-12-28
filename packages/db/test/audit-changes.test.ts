// What each change writes to the audit log (ADR 0061). Every case runs three times in a workspace of
// its own: with the log on it writes exactly the events listed, by the person acting; with it off
// the same change writes none; and when the transaction fails after the change, there's no event.
import { randomBytes, randomUUID } from "node:crypto";
import type { ReportDefinition } from "@backcast/reporting";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  addPlatformApp,
  AUDIT_ACTIONS,
  cancelWorkspaceDeletion,
  connect,
  createApiKey,
  createBrand,
  createInvitation,
  createReport,
  createShareLink,
  deleteReport,
  envMasterKeyring,
  eraseShopifyLogins,
  linkLogin,
  listAuditEvents,
  publishReport,
  reissueInvitation,
  removeAiSettings,
  removeBrandLogo,
  removeConnection,
  removeLogin,
  removeMember,
  removePlatformApp,
  revokeApiKey,
  revokeInvitation,
  revokeReportLinks,
  revokeShareLink,
  saveAiSettings,
  saveConnection,
  saveLogin,
  scheduleWorkspaceDeletion,
  setBrandLogo,
  setCallRailLeads,
  setConnectionConfig,
  setConnectionSwitches,
  setConnectorHidden,
  setLeadActions,
  setLeadEvents,
  setMemberAccess,
  setMemberRole,
  setPurchaseActions,
  setSeoCompetitors,
  shopifyLoginsFor,
  systemDatabase,
  templateReportServices,
  turnOffMcp,
  turnOnMcp,
  updateBrand,
  updatePlatformApp,
  Vault,
  type AuditAction,
  type AuditActor,
  type AuditContext,
  type Connection,
  type ScopedTx,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const definition: ReportDefinition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [{ id: "kpis", type: "kpis", metrics: ["revenue", "orders"] }],
    },
  ],
};
const SHOP = "harbor-tea.myshopify.com";
const NOTHING = "an event's words come from the core, never from data";

/** A workspace of a case's own: Ada owns it, Bo is in it, and it has one brand. */
interface World {
  ws: string;
  brand: string;
  ada: string;
  bo: string;
  vault: Vault;
}
type Event = [action: AuditAction, target: string | null, summary: RegExp];
interface Case<T> {
  name: string;
  /** What's there before, made with the log off. */
  given?: (tx: ScopedTx, w: World) => Promise<T>;
  change: (tx: ScopedTx, w: World, given: T) => Promise<unknown>;
  /** Oldest first. */
  events: Event[];
}
const define = <T = undefined>(c: Case<T>): Case<never> => c as unknown as Case<never>;

const connection = (tx: ScopedTx, w: World, provider = "meta-ads", account = "act_1") =>
  saveConnection(tx, w.ws, {
    brandId: w.brand,
    provider,
    externalAccountId: account,
    name: "Harbor account",
    config: {},
    accountTimeZone: null,
    accountCurrency: null,
  });
const login = (
  tx: ScopedTx,
  w: World,
  provider = "meta-ads",
  credentials: object = { token: "s3cret" },
) =>
  saveLogin(tx, w.vault, w.ws, {
    provider,
    label: "Harbor login",
    identityKey: "id-1",
    stored: { credentials, expiresAt: null },
  });
const publishedReport = async (tx: ScopedTx, w: World) => {
  const made = await createReport(tx, {
    brandId: w.brand,
    name: "Weekly",
    definition,
    userId: w.ada,
  });
  return publishReport(tx, {
    brandId: w.brand,
    id: made.id,
    loadedAt: made.updatedAt,
    userId: w.ada,
  }).then((r) => r?.id ?? "");
};
const shareLink = (tx: ScopedTx, w: World, report: string, createdBy = w.ada) =>
  createShareLink(tx, w.vault, w.ws, {
    brandId: w.brand,
    view: { kind: "saved_report", id: report, controls: {} },
    label: "For the client",
    createdBy,
  }).then((l) => l.linkId);
const invite = (tx: ScopedTx, w: World, invitedBy = w.ada) =>
  createInvitation(tx, {
    workspaceId: w.ws,
    email: "New@example.com",
    role: "admin",
    invitedBy,
  }).then((i) => i.id);
const logo = {
  contentType: "image/png" as const,
  bytes: Buffer.from("x"),
  sha256: "a".repeat(64),
  width: 64,
  height: 64,
};
const app = (tx: ScopedTx, w: World) =>
  addPlatformApp(tx, w.vault, w.ws, {
    kind: "google",
    label: "Our app",
    clientId: "client",
    secret: "s3cret",
    createdBy: w.ada,
  }).then((r) => (r.ok ? r.id : ""));

const CASES: Case<never>[] = [
  define({
    name: "inviting someone",
    change: invite,
    events: [["member.invited", "new@example.com", /join as an admin/]],
  }),
  define({
    name: "revoking an invitation",
    given: invite,
    change: (tx, _w, id) => revokeInvitation(tx, id),
    events: [["member.invitation_revoked", "new@example.com", /^Revoked an invitation\.$/]],
  }),
  define({
    name: "sending an invitation again",
    given: invite,
    change: (tx, _w, id) => reissueInvitation(tx, id),
    events: [["member.invited", "new@example.com", /again/]],
  }),
  define({
    name: "changing a role",
    change: (tx, w) => setMemberRole(tx, w.bo, "admin"),
    events: [["member.role_changed", "Bo", /an admin/]],
  }),
  define({
    name: "making an admin a member, with an invitation they sent",
    given: async (tx, w) => {
      await setMemberRole(tx, w.bo, "admin");
      await invite(tx, w, w.bo);
    },
    change: (tx, w) => setMemberRole(tx, w.bo, "member"),
    events: [
      ["member.role_changed", "Bo", /a member/],
      ["member.invitation_revoked", "new@example.com", /may no longer invite/],
    ],
  }),
  define({
    name: "saving the role someone already has",
    change: (tx, w) => setMemberRole(tx, w.bo, "member"),
    events: [],
  }),
  define({
    name: "holding someone to some brands, with what they made that opens more",
    given: async (tx, w) => {
      await setMemberRole(tx, w.bo, "admin");
      await createApiKey(tx, w.ws, { name: "Looker", brandId: null, createdBy: w.bo });
      await createApiKey(tx, w.ws, { name: "Theirs still", brandId: w.brand, createdBy: w.bo });
      await invite(tx, w, w.bo);
    },
    change: (tx, w) => setMemberAccess(tx, w.bo, { role: "member", brandIds: [w.brand] }),
    events: [
      ["member.role_changed", "Bo", /a member/],
      ["member.scope_changed", "Bo", /^Changed which brands/],
      ["api_key.revoked", "Looker", /now sees less/],
      ["member.invitation_revoked", "new@example.com", /may no longer invite/],
    ],
  }),
  define({
    name: "taking away someone's last brand, and a link to it",
    given: async (tx, w) => {
      await shareLink(tx, w, await publishedReport(tx, w), w.bo);
      await setMemberAccess(tx, w.bo, { role: "member", brandIds: [w.brand] });
    },
    change: (tx, w) => setMemberAccess(tx, w.bo, { role: "member", brandIds: [] }),
    events: [
      ["member.scope_changed", "Bo", /^Changed which brands/],
      ["share_link.revoked", "For the client", /now sees less/],
    ],
  }),
  define({
    name: "making someone held to some brands an admin",
    given: (tx, w) => setMemberAccess(tx, w.bo, { role: "member", brandIds: [w.brand] }),
    change: (tx, w) => setMemberRole(tx, w.bo, "admin"),
    events: [
      ["member.role_changed", "Bo", /an admin/],
      ["member.scope_changed", "Bo", /^Changed which brands/],
    ],
  }),
  define({
    name: "making someone a client, with all they made",
    given: async (tx, w) => {
      await setMemberRole(tx, w.bo, "admin");
      await createApiKey(tx, w.ws, { name: "Their brand's", brandId: w.brand, createdBy: w.bo });
    },
    change: (tx, w) => setMemberAccess(tx, w.bo, { role: "client", brandIds: [w.brand] }),
    events: [
      ["member.role_changed", "Bo", /a client/],
      ["member.scope_changed", "Bo", /^Changed which brands/],
      ["api_key.revoked", "Their brand's", /now sees less/],
    ],
  }),
  define({
    name: "inviting a client",
    change: (tx, w) =>
      createInvitation(tx, {
        workspaceId: w.ws,
        email: "cleo@example.com",
        role: "client",
        brandIds: [w.brand],
        invitedBy: w.ada,
      }),
    events: [["member.invited", "cleo@example.com", /as a client/]],
  }),
  define({
    name: "saving the brands someone already has",
    given: (tx, w) => setMemberAccess(tx, w.bo, { role: "member", brandIds: [w.brand] }),
    change: (tx, w) => setMemberAccess(tx, w.bo, { role: "member", brandIds: [w.brand] }),
    events: [],
  }),
  define({
    name: "inviting someone to some brands",
    change: (tx, w) =>
      createInvitation(tx, {
        workspaceId: w.ws,
        email: "some@example.com",
        role: "member",
        brandIds: [w.brand],
        invitedBy: w.ada,
      }),
    events: [["member.invited", "some@example.com", /only some brands/]],
  }),
  define({
    name: "removing someone, with what they made",
    given: async (tx, w) => {
      await createApiKey(tx, w.ws, { name: "Looker", brandId: null, createdBy: w.bo });
      await shareLink(tx, w, await publishedReport(tx, w), w.bo);
      await invite(tx, w, w.bo);
    },
    change: (tx, w) => removeMember(tx, w.bo),
    events: [
      ["member.removed", "Bo", /^Removed someone/],
      ["api_key.revoked", "Looker", /because the person/],
      ["share_link.revoked", "For the client", /because the person/],
      ["member.invitation_revoked", "new@example.com", /because the person/],
    ],
  }),
  define({
    name: "leaving",
    given: (tx, w) => setMemberRole(tx, w.bo, "owner"),
    change: (tx, w) => removeMember(tx, w.ada),
    events: [["member.removed", "Ada", /^Left the workspace/]],
  }),
  define({
    name: "adding someone who's there already",
    change: (tx, w) => addMember(tx, w.ws, w.bo, "member"),
    events: [],
  }),
  define({
    name: "connecting an account",
    change: (tx, w) => connection(tx, w),
    events: [["connection.added", "Harbor account", /^Connected an account\.$/]],
  }),
  define({
    name: "connecting it again",
    given: (tx, w) => connection(tx, w),
    change: (tx, w) => connection(tx, w),
    events: [["connection.reconnected", "Harbor account", /account again/]],
  }),
  define({
    name: "turning a connection's switches",
    given: (tx, w) => connection(tx, w),
    change: async (tx, w, id) => {
      await setConnectionSwitches(tx, w.brand, id, { enabled: false });
      await setConnectionSwitches(tx, w.brand, id, { inReports: true });
    },
    events: [
      ["connection.changed", "Harbor account", /loading off/],
      ["connection.changed", "Harbor account", /on in reports/],
    ],
  }),
  define({
    name: "changing a connection's settings, once",
    given: (tx, w) => connection(tx, w),
    change: async (tx, w, id) => {
      await setConnectionConfig(tx, w.brand, id, { market: "us" });
      await setConnectionConfig(tx, w.brand, id, { market: "us" });
    },
    events: [["connection.changed", "Harbor account", /settings/]],
  }),
  define({
    name: "removing a connection and its login",
    given: async (tx, w) => {
      const id = await connection(tx, w);
      const loginId = randomUUID();
      // Made over an hour ago: one signed in to just now is kept.
      await tx.execute(`insert into logins (workspace_id, id, provider, label, identity_key, updated_at)
        values ('${w.ws}', '${loginId}', 'meta-ads', 'Harbor login', 'k', now() - interval '2 hours')`);
      await linkLogin(tx, w.ws, id, loginId);
      return id;
    },
    change: (tx, w, id) => removeConnection(tx, w.brand, id, { removeLogins: true }),
    events: [
      ["connection.removed", "Harbor account", /^Removed a connection/],
      ["login.removed", "Harbor login", /with the only connection/],
    ],
  }),
  define({
    name: "adding a login",
    change: (tx, w) => login(tx, w),
    events: [["login.added", "Harbor login", /^Added a login/]],
  }),
  define({
    name: "signing in to a platform again",
    given: (tx, w) => login(tx, w),
    change: (tx, w) => login(tx, w),
    events: [["connection.reconnected", "Harbor login", /Signed in to a platform again/]],
  }),
  define({
    name: "removing a login",
    given: (tx, w) => login(tx, w),
    change: (tx, _w, id) => removeLogin(tx, id),
    events: [["login.removed", "Harbor login", /^Removed a login to a platform\.$/]],
  }),
  define({
    name: "erasing a store Shopify asked to erase",
    given: async (tx, w) => {
      const id = await connection(tx, w, "shopify", SHOP);
      const loginId = await login(tx, w, "shopify", { shop: SHOP, accessToken: "s3cret" });
      await linkLogin(tx, w.ws, id, loginId);
    },
    change: async (tx, w) =>
      eraseShopifyLogins(tx, SHOP, await shopifyLoginsFor(tx, w.vault, SHOP)),
    events: [
      ["connection.removed", "Harbor account", /because Shopify/],
      ["login.removed", "Harbor login", /because Shopify/],
    ],
  }),
  define({
    name: "adding, changing and removing a platform app",
    change: async (tx, w) => {
      const id = await app(tx, w);
      await updatePlatformApp(tx, w.vault, id, { label: "Renamed" });
      await updatePlatformApp(tx, w.vault, id, { label: "Renamed", secret: "s3cret2" });
      await removePlatformApp(tx, id);
    },
    events: [
      ["platform_app.added", "Our app", /^Added/],
      ["platform_app.changed", "Renamed", /name/],
      ["platform_app.changed", "Renamed", /secret/],
      ["platform_app.removed", "Renamed", /^Removed/],
    ],
  }),
  define({
    name: "publishing a report",
    given: (tx, w) =>
      createReport(tx, { brandId: w.brand, name: "Weekly", definition, userId: w.ada }),
    change: (tx, w, made) =>
      publishReport(tx, {
        brandId: w.brand,
        id: made.id,
        loadedAt: made.updatedAt,
        userId: w.ada,
      }),
    events: [["report.published", "Weekly", /^Published/]],
  }),
  define({
    name: "deleting a report, with its links",
    given: async (tx, w) => {
      const id = await publishedReport(tx, w);
      await shareLink(tx, w, id);
      return id;
    },
    change: async (tx, w, id) => {
      await deleteReport(tx, w.brand, id);
      await revokeReportLinks(tx, w.ws, id);
    },
    events: [
      ["report.deleted", "Weekly", /^Deleted a report/],
      ["share_link.revoked", "For the client", /because its report/],
    ],
  }),
  define({
    name: "making and revoking a share link",
    given: publishedReport,
    change: async (tx, w, report) => {
      const id = await shareLink(tx, w, report);
      await revokeShareLink(tx, w.ws, id);
      await revokeShareLink(tx, w.ws, id);
    },
    events: [
      ["share_link.created", "For the client", /^Made/],
      ["share_link.revoked", "For the client", /^Revoked a share link\.$/],
    ],
  }),
  define({
    name: "making and revoking an API key",
    change: async (tx, w) => {
      const { keyId } = await createApiKey(tx, w.ws, { name: "Looker", brandId: null });
      await revokeApiKey(tx, w.ws, keyId);
      await revokeApiKey(tx, w.ws, keyId);
    },
    events: [
      ["api_key.created", "Looker", /^Made/],
      ["api_key.revoked", "Looker", /^Revoked an API key\.$/],
    ],
  }),
  define({
    name: "turning MCP on, making a new key and turning it off",
    change: async (tx, w) => {
      await turnOnMcp(tx, w.ws, { brandId: null });
      await turnOnMcp(tx, w.ws, { brandId: null });
      await turnOffMcp(tx, w.ws);
    },
    events: [
      ["settings.changed", null, /MCP server on/],
      ["api_key.created", "MCP", /^Made/],
      ["api_key.revoked", "MCP", /^Revoked/],
      ["api_key.created", "MCP", /^Made/],
      ["api_key.revoked", "MCP", /^Revoked/],
      ["settings.changed", null, /MCP server off/],
    ],
  }),
  define({
    name: "hiding and showing a platform",
    change: async (tx, w) => {
      await setConnectorHidden(tx, w.ws, "tiktok-ads", true, w.ada);
      await setConnectorHidden(tx, w.ws, "tiktok-ads", true, w.ada);
      await setConnectorHidden(tx, w.ws, "tiktok-ads", false, w.ada);
    },
    events: [
      ["settings.changed", null, /^Hid/],
      ["settings.changed", null, /^Showed/],
    ],
  }),
  define({
    name: "changing and removing the AI settings",
    change: async (tx, w) => {
      await saveAiSettings(tx, w.vault, w.ws, {
        provider: "anthropic",
        model: "a-model",
        baseUrl: null,
        key: { set: "s3cret" },
        monthlyTokenLimit: null,
        updatedBy: w.ada,
      });
      await removeAiSettings(tx, w.ws);
      await removeAiSettings(tx, w.ws);
    },
    events: [
      ["ai_settings.changed", "a-model", /^Changed the AI/],
      ["ai_settings.removed", "a-model", /^Removed the AI/],
    ],
  }),
  define({
    name: "adding a brand",
    change: (tx, w) =>
      createBrand(tx, w.ws, {
        name: "Second <b>brand</b>",
        reportingTimeZone: "UTC",
        reportingCurrency: "USD",
      }),
    events: [["brand.added", "Second <b>brand</b>", /^Added a brand\.$/]],
  }),
  define({
    name: "changing a brand, only where it changed",
    change: async (tx, w) => {
      await updateBrand(tx, w.brand, { name: "Harbor Tea" });
      await updateBrand(tx, w.brand, { name: "Harbor", businessType: "both" });
      await updateBrand(tx, w.brand, { accentColor: "#112233" });
      await setBrandLogo(tx, w.ws, w.brand, logo);
      await removeBrandLogo(tx, w.brand);
      await setLeadEvents(tx, w.brand, ["sign_up"]);
      await setCallRailLeads(tx, w.brand, { calls: "all_calls", forms: "none" });
      await setLeadActions(tx, w.brand, []);
      await setPurchaseActions(tx, w.brand, []);
      await setSeoCompetitors(tx, w.brand, ["example.com"]);
    },
    events: [
      ["brand.changed", "Harbor", /name/],
      ["brand.changed", "Harbor", /business type/],
      ["brand.changed", "Harbor", /color/],
      ["brand.changed", "Harbor", /logo/],
      ["brand.changed", "Harbor", /logo/],
      ["brand.changed", "Harbor", /leads/],
      ["brand.changed", "Harbor", /leads/],
      ["brand.changed", "Harbor", /leads/],
      ["brand.changed", "Harbor", /purchases/],
      ["brand.changed", "Harbor", /competitors/],
    ],
  }),
  define({
    name: "scheduling and canceling the workspace's deletion",
    change: async (tx, w) => {
      await scheduleWorkspaceDeletion(tx, w.ws, w.ada);
      await scheduleWorkspaceDeletion(tx, w.ws, w.ada);
      await cancelWorkspaceDeletion(tx, w.ws);
      await cancelWorkspaceDeletion(tx, w.ws);
    },
    events: [
      ["workspace.deletion_scheduled", null, /^Scheduled/],
      ["workspace.deletion_canceled", null, /^Canceled/],
    ],
  }),
];

/** Joining is tested below; the rest have no function in this package that makes them. */
const ELSEWHERE: AuditAction[] = [
  "member.joined",
  // Nothing in the core does these yet.
  "member.scope_changed",
  "brand.archived",
  // Written by the web app's sign-in and the operate-as store.
  "auth.signed_in",
  "auth.signed_out",
  // workspace-sessions.test.ts
  "auth.handed_off",
  // account-ways.test.ts, and packages/auth's tests
  "auth.password_changed",
  "auth.way_added",
  "auth.way_removed",
  "auth.account_claimed",
  // sso-sign-in.test.ts, sso-providers.test.ts
  "auth.sso_signed_in",
  "auth.sso_refused",
  "auth.sso_provider_added",
  "auth.sso_provider_changed",
  "auth.sso_provider_removed",
  "auth.sign_in_failed",
  "operate_as.started",
  "operate_as.opened",
  "operate_as.ended",
];

it("covers every action", () => {
  const covered = new Set(CASES.flatMap((c) => c.events.map(([action]) => action)));
  expect(AUDIT_ACTIONS.filter((a) => !covered.has(a) && !ELSEWHERE.includes(a))).toEqual([]);
});

describe.runIf(adminUrl)("changes in the audit log", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  let vault: Vault;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_audit_changes");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl);
    vault = new Vault(
      envMasterKeyring({ BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
    );
  }, 120_000);

  afterAll(async () => {
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  async function world(): Promise<World> {
    const w = {
      ws: randomUUID(),
      brand: randomUUID(),
      ada: randomUUID(),
      bo: randomUUID(),
      vault,
    };
    const tag = w.ws.slice(0, 8);
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'W', $2)", [
      w.ws,
      `w-${tag}`,
    ]);
    await admin.query(
      "insert into users (id, email, name) values ($1, $2, 'Ada'), ($3, $4, 'Bo')",
      [w.ada, `ada-${tag}@example.com`, w.bo, `bo-${tag}@example.com`],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $2, 'owner'), ($1, $3, 'member')`,
      [w.ws, w.ada, w.bo],
    );
    await conn.tenant.withWorkspace(w.ws, (tx) =>
      tx.execute(`insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
        values ('${w.ws}', '${w.brand}', 'Harbor Tea', 'UTC', 'USD')`),
    );
    return w;
  }
  const actor = (w: World): AuditActor => ({
    kind: "user",
    userId: w.ada,
    name: "Ada",
    email: `ada-${w.ws.slice(0, 8)}@example.com`,
  });
  const events = async (w: World) =>
    (await conn.tenant.withWorkspace(w.ws, (tx) => listAuditEvents(tx))).events.reverse();

  async function start(c: Case<never>) {
    const w = await world();
    const given = await conn.tenant.withWorkspace(
      w.ws,
      async (tx) => (await c.given?.(tx, w)) as never,
    );
    expect(await events(w)).toEqual([]);
    const run = (audit: AuditContext | null, after: () => void = () => undefined) =>
      conn.tenant.withWorkspace(
        w.ws,
        async (tx) => {
          await c.change(tx, w, given);
          after();
        },
        { audit },
      );
    return { w, run };
  }

  describe.each(CASES.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    it("writes its events, by the person acting", async () => {
      const { w, run } = await start(c);
      await run({ workspaceId: w.ws, actor: actor(w) });
      const written = await events(w);
      expect(written.map((e) => [e.action, e.target?.label ?? null])).toEqual(
        c.events.map(([action, label]) => [action, label]),
      );
      for (const [i, event] of written.entries()) {
        expect(event.summary).toMatch(c.events[i]?.[2] ?? /^$/);
        expect(event.actor).toEqual(actor(w));
        expect(event.ip).toBeNull();
        expect(event.userAgent).toBeNull();
        if (event.target?.label) expect(event.summary, NOTHING).not.toContain(event.target.label);
      }
      // No secret, token or hash, in any column.
      expect(JSON.stringify(written)).not.toMatch(/s3cret|bck_/);
    });

    it("writes nothing with the log off", async () => {
      const { w, run } = await start(c);
      await run(null);
      expect(await events(w)).toEqual([]);
    });

    it("writes nothing when the change fails", async () => {
      const { w, run } = await start(c);
      await expect(
        run({ workspaceId: w.ws, actor: actor(w) }, () => {
          throw new Error("failed after");
        }),
      ).rejects.toThrow("failed after");
      expect(await events(w)).toEqual([]);
    });
  });

  it("names a host's staff viewing as someone, never as them leaving", async () => {
    const w = await world();
    const staff: AuditActor = {
      kind: "staff",
      staffEmail: "sam@host.example",
      userId: w.bo,
      name: "Bo",
      email: "bo@example.com",
    };
    await conn.tenant.withWorkspace(w.ws, (tx) => removeMember(tx, w.bo), {
      audit: { workspaceId: w.ws, actor: staff },
    });
    const [event] = await events(w);
    expect(event).toMatchObject({ actor: staff, summary: "Removed someone from the workspace." });
  });

  describe("joining", () => {
    const joining = async (audited: boolean, email = "new@example.com") => {
      const w = await world();
      const user = { id: randomUUID(), email: `new-${w.ws.slice(0, 8)}@example.com` };
      await admin.query("insert into users (id, email) values ($1, $2)", [user.id, user.email]);
      const { token } = await conn.tenant.withWorkspace(w.ws, (tx) =>
        createInvitation(tx, {
          workspaceId: w.ws,
          email: email === "new@example.com" ? user.email : email,
          role: "member",
          invitedBy: w.ada,
        }),
      );
      const me: AuditActor = { kind: "user", userId: user.id, name: null, email: user.email };
      const outcome = await system.acceptInvitation(
        token,
        user,
        undefined,
        audited ? { workspaceId: w.ws, actor: me } : null,
      );
      return { w, me, outcome, token, user };
    };

    it("writes one event by the person who joined", async () => {
      const { w, me, outcome, token, user } = await joining(true);
      expect(outcome.ok).toBe(true);
      const target = { type: "member", id: user.id, label: user.email };
      expect(await events(w)).toMatchObject([
        { action: "member.joined", actor: me, target, summary: "Joined the workspace." },
      ]);
      // The same link again joins no one.
      const again = { workspaceId: w.ws, actor: me };
      expect(await system.acceptInvitation(token, user, undefined, again)).toMatchObject({
        reason: "accepted",
      });
      expect(await events(w)).toHaveLength(1);
    });

    it("writes none with the log off, or when they can't join", async () => {
      const off = await joining(false);
      expect(off.outcome.ok).toBe(true);
      expect(await events(off.w)).toEqual([]);
      const refused = await joining(true, "someone-else@example.com");
      expect(refused.outcome).toEqual({ ok: false, reason: "wrong_email" });
      expect(await events(refused.w)).toEqual([]);
    });

    it("writes one for someone added to the demo, and none if they were in it", async () => {
      const w = await world();
      const cy = randomUUID();
      await admin.query("insert into users (id, email) values ($1, $2)", [cy, `${cy}@example.com`]);
      const me: AuditActor = { kind: "user", userId: cy, name: "Cy", email: "cy@example.com" };
      for (let i = 0; i < 2; i += 1) {
        await conn.tenant.withWorkspace(w.ws, (tx) => addMember(tx, w.ws, cy, "member"), {
          audit: { workspaceId: w.ws, actor: me },
        });
      }
      expect(await events(w)).toMatchObject([{ action: "member.joined", actor: me }]);
    });
  });

  it("logs a version a plugin's template published as the system's", async () => {
    const w = await world();
    const template = { source: "@example/host", id: "weekly", version: 1, locked: true };
    const report = await conn.tenant.withWorkspace(w.ws, async (tx) => {
      const base = { brandId: w.brand, userId: w.ada };
      const made = await createReport(tx, { ...base, name: "Weekly", definition, template });
      await publishReport(tx, { ...base, id: made.id, loadedAt: made.updatedAt });
      return made.id;
    });
    const services = (on: boolean) =>
      templateReportServices(conn.tenant, "@example/host", async (workspaceId) =>
        on ? { workspaceId, actor: { kind: "system" } } : null,
      );
    const propose = (on: boolean, version: number, publish: boolean) =>
      services(on).proposeDraft(w.ws, {
        reportId: report,
        templateId: "weekly",
        version,
        definition,
        publish,
      });
    expect(await propose(false, 2, true)).toBe("published");
    expect(await propose(true, 3, false)).toBe("proposed");
    expect(await events(w)).toEqual([]);
    expect(await propose(true, 4, true)).toBe("published");
    expect(await events(w)).toMatchObject([
      {
        action: "report.published",
        actor: { kind: "system" },
        target: { type: "report", id: report, label: "Weekly" },
      },
    ]);
  });
});
