// Email from plugins (CR-22, migration 0103): the core looks up who it's for, sends each their own
// copy, counts recipients toward hourly limits per plugin and kind, and records every send, as
// backcast_system only.
import { randomUUID } from "node:crypto";
import type { EmailMessage } from "@backcast/core/email";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  pluginMailServices,
  systemDatabase,
  type PluginEmail,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("email from plugins", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let system: SystemDatabase;
  const W = randomUUID();
  const OTHER = randomUUID();
  const owner = randomUUID();
  const member = randomUUID();
  const outsider = randomUUID();
  let outbox: EmailMessage[] = [];
  let failFor = new Set<string>();
  let canSend = true;
  const env = {
    BACKCAST_BASE_URL: "https://backcast.example.com",
    BACKCAST_PLUGIN_EMAILS_PER_HOUR: "1000",
  };
  const mail = (
    plugin = "@example/host",
    e: Record<string, string> = env,
    originFor?: (id: string) => Promise<string | null>,
  ) =>
    pluginMailServices(
      {
        system: () => system,
        canSend: () => canSend,
        send: async (m) => {
          if (failFor.has(m.to)) throw new Error("rejected");
          outbox.push(m);
        },
        env: e,
        ...(originFor ? { originFor } : {}),
      },
      plugin,
    );
  const notice = (over: Partial<PluginEmail> = {}): PluginEmail => ({
    workspaceId: W,
    to: "owners",
    kind: "trial-ending",
    subject: "Your trial ends in 3 days",
    paragraphs: ["Choose a plan to keep your reports.", "<b>Thanks</b>"],
    button: { label: "Choose a plan", href: "/settings" },
    ...over,
  });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_plugin_mail");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    system = systemDatabase(db.systemUrl);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'Acme', 'acme'), ($2, 'Other', 'other')",
      [W, OTHER],
    );
    await admin.query(
      `insert into users (id, email) values ($1, 'owner@example.com'), ($2, 'member@example.com'),
       ($3, 'outsider@example.com')`,
      [owner, member, outsider],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $2, 'owner'), ($1, $3, 'member'), ($4, $5, 'owner')`,
      [W, owner, member, OTHER, outsider],
    );
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    outbox = [];
    failFor = new Set();
    canSend = true;
    await admin.query("delete from plugin_emails");
  });

  it("puts a path on the workspace's custom domain, when it has one", async () => {
    await mail(undefined, env, async (id) =>
      id === W ? "https://reports.agency.example" : null,
    ).send(notice());
    expect(outbox[0]?.text).toContain("Choose a plan: https://reports.agency.example/settings");
  });

  it("sends the owners each a copy in the core's layout, and records it", async () => {
    const receipt = await mail().send(notice());
    expect(receipt).toMatchObject({ outcome: "sent", sent: 1, failed: 0 });
    expect(outbox).toHaveLength(1);
    const [m] = outbox;
    expect(m?.to).toBe("owner@example.com");
    expect(m?.subject).toBe("Your trial ends in 3 days");
    // A path is on the workspace's own address; text is never markup.
    expect(m?.text).toContain("Choose a plan: https://backcast.example.com/w/acme/settings");
    expect(m?.html).toContain("&lt;b&gt;Thanks&lt;/b&gt;");
    expect(m?.text).toContain("You're getting this as an owner of Acme on Backcast.");
    expect(await mail().sent(W)).toEqual([
      expect.objectContaining({
        emailId: receipt.emailId,
        plugin: "@example/host",
        kind: "trial-ending",
        audience: "owners",
        recipients: [owner],
        failed: [],
        outcome: "sent",
      }),
    ]);
  });

  it("sends to every member, or to one member only", async () => {
    await mail().send(notice({ to: "members" }));
    expect(outbox.map((m) => m.to).sort()).toEqual(["member@example.com", "owner@example.com"]);
    outbox = [];
    await mail().send(notice({ to: { userId: member } }));
    expect(outbox.map((m) => m.to)).toEqual(["member@example.com"]);
  });

  it("counts a client out of the members, and in when named (ADR 0060)", async () => {
    const client = randomUUID();
    await admin.query("insert into users (id, email) values ($1, 'client@example.com')", [client]);
    await admin.query(
      `insert into memberships (workspace_id, user_id, role, all_brands)
       values ($1, $2, 'client', false)`,
      [W, client],
    );
    try {
      await mail().send(notice({ to: "members" }));
      expect(outbox.map((m) => m.to).sort()).toEqual(["member@example.com", "owner@example.com"]);
      outbox = [];
      await mail().send(notice({ to: { userId: client } }));
      expect(outbox.map((m) => m.to)).toEqual(["client@example.com"]);
    } finally {
      await admin.query("delete from memberships where user_id = $1", [client]);
    }
  });

  it("sends nothing to someone outside the workspace", async () => {
    const receipt = await mail().send(notice({ to: { userId: outsider } }));
    expect(receipt.outcome).toBe("not_needed");
    expect(outbox).toEqual([]);
  });

  it("answers off, and records it, when email isn't set up", async () => {
    canSend = false;
    const receipt = await mail().send(notice());
    expect(receipt.outcome).toBe("off");
    expect(outbox).toEqual([]);
    expect((await mail().sent(W)).map((r) => r.outcome)).toEqual(["off"]);
  });

  it("limits each kind per workspace separately", async () => {
    const many = Array.from({ length: 50 }, () => mail().send(notice({ to: "members" })));
    const outcomes = (await Promise.all(many)).map((r) => r.outcome);
    // Two recipients each: 100 an hour in a workspace, so 50 sends fit, and the next doesn't.
    expect(outcomes.every((o) => o === "sent")).toBe(true);
    expect((await mail().send(notice())).outcome).toBe("limited");
    // Another kind, or another plugin, counts on its own.
    expect((await mail().send(notice({ kind: "billing" }))).outcome).toBe("sent");
    expect((await mail("@example/other").send(notice())).outcome).toBe("sent");
    // So does another workspace.
    expect((await mail().send(notice({ workspaceId: OTHER }))).outcome).toBe("sent");
  });

  it("limits each kind on the install", async () => {
    const tight = { ...env, BACKCAST_PLUGIN_EMAILS_PER_HOUR: "2" };
    expect((await mail("@example/host", tight).send(notice())).outcome).toBe("sent");
    expect((await mail("@example/host", tight).send(notice({ workspaceId: OTHER }))).outcome).toBe(
      "sent",
    );
    expect((await mail("@example/host", tight).send(notice())).outcome).toBe("limited");
  });

  it("records who it failed for, and failed when it went to nobody", async () => {
    failFor = new Set(["member@example.com"]);
    const some = await mail().send(notice({ to: "members" }));
    expect(some).toMatchObject({ outcome: "sent", sent: 1, failed: 1 });
    failFor = new Set(["owner@example.com"]);
    const none = await mail().send(notice());
    expect(none).toMatchObject({ outcome: "failed", sent: 0, failed: 1 });
    const records = await mail().sent(W);
    expect(records.find((r) => r.emailId === some.emailId)?.failed).toEqual([member]);
    expect(records.find((r) => r.emailId === none.emailId)?.outcome).toBe("failed");
  });

  it("lists only the plugin's own sends", async () => {
    await mail().send(notice());
    expect(await mail("@example/other").sent(W)).toEqual([]);
  });

  it("refuses a bad request, recording nothing", async () => {
    const bad: Partial<PluginEmail>[] = [
      { kind: "Has Spaces" },
      { subject: "two\nlines" },
      { paragraphs: [] },
      { button: { label: "Go", href: "javascript:alert(1)" } },
      { button: { label: "Go", href: "//evil.example" } },
      { button: { label: "Go", href: "http://plain.example" } },
      { to: { userId: "nope" } },
    ];
    for (const over of bad) {
      await expect(mail().send(notice(over)), JSON.stringify(over)).rejects.toThrow();
    }
    await expect(mail().send(notice({ workspaceId: randomUUID() }))).rejects.toThrow(
      /no workspace/,
    );
    expect(await mail().sent(W)).toEqual([]);
  });

  it("can't be read by the app role", async () => {
    await mail().send(notice());
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await expect(app.query("select * from plugin_emails")).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });
});
