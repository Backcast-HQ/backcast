// Plugin email to people outside the workspace (CR-25, ADR 0059): checked addresses and names,
// limits over every kind together, an opt-out no plugin can undo, a brand's dress, one real PDF,
// and no address kept anywhere.
import { randomBytes, randomUUID } from "node:crypto";
import type { EmailMessage } from "@backcast/core/email";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  checkPluginEmail,
  connect,
  envMasterKeyring,
  MAX_ATTACHMENT_BYTES,
  OUTSIDE_EMAIL_CAP,
  pluginMailServices,
  systemDatabase,
  Vault,
  type Connection,
  type PluginEmail,
  type PluginMailDeps,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const W = randomUUID();
const OTHER = randomUUID();
const brand = randomUUID();
const otherBrand = randomUUID();
const archived = randomUUID();
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const report = (over: Partial<PluginEmail> = {}): PluginEmail => ({
  workspaceId: W,
  to: { emails: ["ana@client.example", "ben@client.example"] },
  kind: "monthly-report",
  subject: "November report",
  paragraphs: ["Here is your report."],
  ...over,
});

describe("checkPluginEmail, for addresses outside", () => {
  const refuses = (over: object, why: RegExp) =>
    expect(
      () => checkPluginEmail(report(over as Partial<PluginEmail>)),
      JSON.stringify(over),
    ).toThrow(why);

  it("takes bare addresses, each once, and nothing that could add another", () => {
    const many = checkPluginEmail(
      report({ to: { emails: [" Ana@Client.example ", "ana@client.example", "o'b+x@a-b.co.uk"] } }),
    );
    expect(many.outside?.addresses).toEqual(["Ana@Client.example", "o'b+x@a-b.co.uk"]);
    for (const bad of [
      "",
      "ana",
      "ana@client",
      "Ana <ana@client.example>",
      "ana@client.example, ben@client.example",
      "ana@client.example\r\nBcc: ben@client.example",
      "ana@client.example\nx",
      '"a b"@client.example',
      "ana@[127.0.0.1]",
      "ana@127.0.0.1",
      "ana@-client.example",
      "a..b@client.example",
      `${"a".repeat(65)}@client.example`,
      `ana@${"a".repeat(250)}.example`,
      "аna@сlient.example",
      42,
      null,
    ]) {
      refuses({ to: { emails: [bad] } }, /to\.emails\[0\] isn't an email address/);
    }
    refuses({ to: { emails: [] } }, /1 to 20/);
    refuses({ to: { emails: Array.from({ length: 21 }, (_, i) => `a${i}@b.example`) } }, /1 to 20/);
    // A bad address isn't repeated back, where a log would keep it.
    expect(() => checkPluginEmail(report({ to: { emails: ["who@secret"] } }))).not.toThrow(/who/);
  });

  it("takes a plain sender's name, and none that breaks a header or reads as an address or link", () => {
    for (const good of ["Acme Agency", "Acme, Inc.", "Café Olé", "Smith & Co"]) {
      expect(checkPluginEmail(report({ fromName: good })).outside?.fromName).toBe(good);
    }
    for (const bad of [
      "",
      "x".repeat(61),
      "Acme\r\nBcc: x@y.example",
      "Acme\u0000",
      "Acme‮",
      "support@bank.example",
      "Acme <ceo@bank.example>",
      'Acme" <x>',
      "bank.example",
      "https://bank.example",
    ]) {
      refuses({ fromName: bad }, /fromName/);
    }
    refuses({ replyTo: "x@y.example\nBcc: z@y.example" }, /replyTo/);
  });

  it("takes one PDF by its bytes, not its name, up to 10 MB", () => {
    const file = (content: unknown, filename = "Report, Nov.pdf") => ({
      attachment: { filename, content },
    });
    const kept = checkPluginEmail(report(file(new Uint8Array(PDF)) as Partial<PluginEmail>));
    expect(kept.outside?.attachment?.content.equals(PDF)).toBe(true);
    refuses(file(Buffer.from("<html>hello</html>%%EOF")), /isn't a PDF/);
    refuses(file(Buffer.from("%PDF-1.7 cut short")), /isn't a PDF/);
    refuses(file("%PDF-1.7 %%EOF"), /bytes/);
    const big = Buffer.concat([PDF, Buffer.alloc(MAX_ATTACHMENT_BYTES), Buffer.from("%%EOF")]);
    refuses(file(big), /10 MB/);
    for (const name of ["report.exe", "../x.pdf", 'a".pdf', "a\r\nb.pdf", ".pdf"]) {
      refuses(file(PDF, name), /filename/);
    }
  });

  it("keeps the outside options for outside email", () => {
    for (const only of [
      { brandId: brand },
      { fromName: "Acme" },
      { replyTo: "a@b.example" },
      { attachment: { filename: "a.pdf", content: PDF } },
    ]) {
      refuses({ to: "owners", ...only }, /only for email to addresses/);
    }
  });
});

describe.runIf(adminUrl)("plugin email outside a workspace", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let c: Connection;
  let system: SystemDatabase;
  const vault = new Vault(
    envMasterKeyring({ NODE_ENV: "test", BACKCAST_MASTER_KEY: randomBytes(32).toString("base64") }),
  );
  const env = { BACKCAST_BASE_URL: "https://app.example.com" };
  let outbox: EmailMessage[] = [];
  let failFor = new Set<string>();

  const mail = (plugin = "@example/reports", over: Partial<PluginMailDeps> = {}) =>
    pluginMailServices(
      {
        system: () => system,
        canSend: () => true,
        send: async (m) => {
          if (failFor.has(m.to)) throw new Error("rejected");
          outbox.push(m);
        },
        outside: () => ({ tenant: c.tenant, vault }),
        env,
        ...over,
      },
      plugin,
    );
  const tokenIn = (m: EmailMessage | undefined) =>
    /\/unsubscribe\/([a-z0-9]{16}_[A-Za-z0-9_-]{43})/.exec(m?.text ?? "")?.[1] ?? "";
  const to = (...emails: string[]) => report({ to: { emails } });

  beforeAll(async () => {
    db = await migratedDatabase("backcast_outside_mail");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    c = connect(db.appUrl, { max: 2 });
    system = systemDatabase(db.systemUrl);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'Acme Agency', 'out-a'), ($2, 'Other', 'out-b')",
      [W, OTHER],
    );
    await admin.query(
      `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency, accent_color, archived_at)
       values ($1, $2, 'Harbor <b>Tea</b>', 'UTC', 'USD', '#5e2f6e', null),
              ($1, $3, 'Old', 'UTC', 'USD', null, now()),
              ($4, $5, 'Theirs', 'UTC', 'USD', null, null)`,
      [W, brand, archived, OTHER, otherBrand],
    );
    await admin.query(
      `insert into brand_logos (workspace_id, brand_id, content_type, bytes, sha256, width, height)
       values ($1, $2, 'image/png', $3, $4, 64, 64)`,
      [W, brand, Buffer.from("logo"), "0".repeat(64)],
    );
    const people = [
      ["confirmed@acme.example", true, W],
      ["unconfirmed@acme.example", false, W],
      ["other@acme.example", true, OTHER],
      ["client@acme.example", true, W, "client"],
    ] as const;
    for (const [email, verified, workspace, role = "owner"] of people) {
      const id = randomUUID();
      await admin.query("insert into users (id, email, email_verified) values ($1, $2, $3)", [
        id,
        email,
        verified,
      ]);
      await admin.query(
        "insert into memberships (workspace_id, user_id, role, all_brands) values ($1, $2, $3, $4)",
        [workspace, id, role, role === "owner"],
      );
    }
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await c?.close();
    await admin?.end();
    await db?.drop();
  });

  beforeEach(async () => {
    outbox = [];
    failFor = new Set();
    await admin.query("delete from plugin_emails");
    await admin.query("delete from outside_recipients");
  });

  it("sends each address a copy of its own, dressed as the brand, with the PDF and a way out", async () => {
    const receipt = await mail().send(
      report({
        brandId: brand,
        fromName: "Acme Agency",
        replyTo: "Confirmed@acme.example",
        attachment: { filename: "November.pdf", content: PDF },
        button: { label: "Open the report", href: "/r/abc" },
      }),
    );
    expect(receipt).toMatchObject({ outcome: "sent", sent: 2, failed: 0, unsubscribed: 0 });
    expect(outbox.map((m) => m.to)).toEqual(["ana@client.example", "ben@client.example"]);
    const [ana, ben] = outbox;
    expect(ana).toMatchObject({ fromName: "Acme Agency", replyTo: "Confirmed@acme.example" });
    // Nobody sees who else it went to.
    expect(JSON.stringify(ana)).not.toContain("ben@");
    expect(ana?.attachments?.map((a) => [a.filename, a.contentType, a.cid !== undefined])).toEqual([
      ["logo.png", "image/png", true],
      ["November.pdf", "application/pdf", false],
    ]);
    expect(ana?.html).toContain("Harbor");
    expect(ana?.html).not.toContain("<b>Tea");
    expect(ana?.html).toContain("background:#5e2f6e");
    expect(ana?.html).not.toMatch(/<img[^>]+src="http/);
    expect(ana?.text).toContain("Open the report: https://app.example.com/r/abc");
    expect(ana?.text).toContain("Acme Agency sent you this with Backcast.");
    const token = tokenIn(ana);
    expect(ana?.headers).toEqual({
      "List-Unsubscribe": `<https://app.example.com/api/unsubscribe/${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
    expect(tokenIn(ben)).not.toBe(token);
    expect(await system.unsubscribe.view(token)).toEqual({
      workspaceId: W,
      workspaceName: "Acme Agency",
      unsubscribed: false,
    });
    expect(await mail().sent(W)).toEqual([
      expect.objectContaining({
        emailId: receipt.emailId,
        audience: "outside",
        recipients: [],
        outside: 2,
        outsideFailed: 0,
        outcome: "sent",
      }),
    ]);
  });

  it("puts its links on the workspace's custom domain, and never the one click", async () => {
    const asked: string[] = [];
    const originFor = async (id: string) => {
      asked.push(id);
      return "https://reports.agency.example";
    };
    await mail(undefined, { originFor }).send(
      report({ button: { label: "Open the report", href: "/r/abc" } }),
    );
    const [ana] = outbox;
    const token = tokenIn(ana);
    expect(ana?.text).toContain("Open the report: https://reports.agency.example/r/abc");
    expect(ana?.text).toContain(`https://reports.agency.example/unsubscribe/${token}`);
    // An opt-out must work whatever becomes of the domain.
    expect(ana?.headers?.["List-Unsubscribe"]).toBe(
      `<https://app.example.com/api/unsubscribe/${token}>`,
    );
    expect(asked).toEqual([W]);
  });

  it("skips an address that unsubscribed, for that kind and workspace only", async () => {
    await mail().send(report());
    const token = tokenIn(outbox[0]);
    await system.unsubscribe.stop(token);
    outbox = [];
    // Whatever the case it's typed in.
    expect(await mail().send(to("ANA@client.example", "ben@client.example"))).toMatchObject({
      outcome: "sent",
      sent: 1,
      unsubscribed: 1,
    });
    expect(outbox.map((m) => m.to)).toEqual(["ben@client.example"]);
    // The link is the same in every email of a kind.
    outbox = [];
    expect(await mail().send(to("ana@client.example"))).toMatchObject({
      outcome: "not_needed",
      sent: 0,
      unsubscribed: 1,
    });
    expect(outbox).toEqual([]);
    const only = { emails: ["ana@client.example"] };
    for (const other of [
      mail().send(report({ to: only, kind: "alert" })),
      mail("@example/other").send(report({ to: only })),
      mail().send(report({ to: only, workspaceId: OTHER })),
    ]) {
      expect(await other).toMatchObject({ outcome: "sent", sent: 1 });
    }
  });

  it("keeps no address: only hashes, different in every workspace", async () => {
    await mail().send(to("ana@client.example"));
    await mail().send({ ...to("ana@client.example"), workspaceId: OTHER });
    const rows = (await admin.query("select * from outside_recipients")).rows;
    const sends = (await admin.query("select * from plugin_emails")).rows;
    expect(JSON.stringify([rows, sends])).not.toMatch(/client\.example|ana@|"ana/i);
    expect(new Set(rows.map((r) => r.address_hash)).size).toBe(2);
    // The link's secret isn't there either.
    // After the 16-character id and its "_": the secret can hold a "_" of its own.
    const secret = tokenIn(outbox[0]).slice(17);
    expect(secret).toHaveLength(43);
    expect(JSON.stringify(rows)).not.toContain(secret);
  });

  it("limits a workspace over every kind and plugin, one address in a day, and the install", async () => {
    const list = (n: number, at: string) =>
      Array.from({ length: n }, (_, i) => `p${i}@${at}.example`);
    for (let i = 0; i < 5; i++) {
      const sent = await mail(`@example/${i}`).send(
        report({ to: { emails: list(20, `c${i}`) }, kind: `kind-${i}` }),
      );
      expect(sent.outcome).toBe("sent");
    }
    expect(OUTSIDE_EMAIL_CAP.workspacePerHour).toBe(100);
    outbox = [];
    expect(await mail().send(report({ kind: "fresh" }))).toMatchObject({
      outcome: "limited",
      sent: 0,
    });
    expect(outbox).toEqual([]);
    // Another workspace has its own, until the install's is reached.
    const there = { workspaceId: OTHER };
    expect((await mail().send(report(there))).outcome).toBe("sent");
    const tight = mail("@example/reports", {
      env: { ...env, BACKCAST_PLUGIN_EMAILS_PER_HOUR: "103" },
    });
    expect((await tight.send(report(there))).outcome).toBe("limited");

    await admin.query("delete from plugin_emails");
    for (let i = 0; i < OUTSIDE_EMAIL_CAP.addressPerDay; i++) {
      const kind = `kind-${i}`;
      expect((await mail().send({ ...to("ana@client.example"), kind })).outcome).toBe("sent");
    }
    // Hours later still, though the hourly limits have passed.
    await admin.query("update plugin_emails set created_at = now() - interval '5 hours'");
    expect((await mail().send(report())).outcome).toBe("limited");
    expect((await mail().send(to("ben@client.example"))).outcome).toBe("sent");
    await admin.query("update plugin_emails set created_at = now() - interval '25 hours'");
    expect((await mail().send(report())).outcome).toBe("sent");
  });

  it("holds the limit when sends arrive together", async () => {
    const all = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        mail().send(
          report({
            to: { emails: Array.from({ length: 20 }, (_, n) => `p${n}@x${i}.example`) },
          }),
        ),
      ),
    );
    expect(all.filter((r) => r.outcome === "sent")).toHaveLength(5);
    expect(outbox).toHaveLength(100);
  });

  it("records who it failed for, which still counts", async () => {
    failFor = new Set(["ana@client.example"]);
    expect(await mail().send(report())).toMatchObject({ outcome: "sent", sent: 1, failed: 1 });
    failFor.add("ben@client.example");
    expect(await mail().send(report())).toMatchObject({ outcome: "failed", sent: 0, failed: 2 });
    expect((await mail().sent(W)).map((r) => [r.outcome, r.outside, r.outsideFailed])).toEqual([
      ["failed", 2, 2],
      ["sent", 2, 1],
    ]);
  });

  it("refuses a reply address that isn't confirmed or on the team, a client's too, and a brand that isn't here", async () => {
    for (const replyTo of [
      "unconfirmed@acme.example",
      "other@acme.example",
      "nobody@acme.example",
      "client@acme.example",
    ]) {
      await expect(mail().send(report({ replyTo }))).rejects.toThrow(/confirmed address/);
    }
    for (const brandId of [otherBrand, archived, randomUUID()]) {
      await expect(mail().send(report({ brandId }))).rejects.toThrow(/no active brand/);
    }
    expect(outbox).toEqual([]);
    expect((await admin.query("select 1 from plugin_emails")).rowCount).toBe(0);
  });

  it("refuses in a session, a read-only workspace and one being deleted, and says off without email", async () => {
    const refused = (over: Partial<PluginMailDeps>) =>
      mail("@example/reports", over).send(report());
    await expect(refused({ operating: async () => true })).rejects.toThrow(/session/);
    await expect(refused({ readOnly: async () => true })).rejects.toThrow(/read only/);
    await expect(mail().send(report({ workspaceId: randomUUID() }))).rejects.toThrow(/workspace/);
    await admin.query(
      "update workspaces set deletion_requested_at = now(), delete_after = now() + interval '7 days', deletion_origin = 'host' where id = $1",
      [W],
    );
    await expect(refused({})).rejects.toThrow(/deletion/);
    // Its members can still be told.
    expect((await mail().send(report({ to: "owners" }))).outcome).toBe("sent");
    await admin.query(
      "update workspaces set deletion_requested_at = null, delete_after = null, deletion_origin = null",
    );
    expect(await refused({ canSend: () => false })).toMatchObject({ outcome: "off", sent: 0 });
    expect(outbox.filter((m) => m.to.endsWith("client.example"))).toEqual([]);
  });
});
