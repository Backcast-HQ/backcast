// Unsubscribe links (CR-25, ADR 0059, migration 0121): opening one changes nothing, stopping is
// for good, a wrong token finds nothing, and only the system role reaches the rows, which hold no
// address and which nobody can clear.
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashSecret } from "../src/api-keys.ts";
import { systemDatabase, type SystemDatabase } from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("unsubscribe links", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let system: SystemDatabase;
  const W = randomUUID();
  const secret = randomBytes(32).toString("base64url");
  const id = "abcdefgh12345678";
  const token = `${id}_${secret}`;
  const seed = (rowId: string, kind: string, by = secret) =>
    admin.query(
      `insert into outside_recipients (workspace_id, id, plugin, kind, address_hash, secret_hash)
       values ($1, $2, '@example/host', $3, $4, $5)`,
      [W, rowId, kind, `fp1.${"a".repeat(43)}`, hashSecret(by)],
    );

  beforeAll(async () => {
    db = await migratedDatabase("backcast_unsubscribe");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    system = systemDatabase(db.systemUrl);
    await admin.query("insert into workspaces (id, name, slug) values ($1, 'Acme', 'unsub')", [W]);
    await seed(id, "report");
    await seed("zzzzzzzz12345678", "other");
  }, 120_000);
  afterAll(async () => {
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  it("changes nothing when it's opened, and stops that kind of email once asked", async () => {
    const open = { workspaceId: W, workspaceName: "Acme", unsubscribed: false };
    expect(await system.unsubscribe.view(token)).toEqual(open);
    expect(await system.unsubscribe.view(token)).toEqual(open);
    expect(await system.unsubscribe.stop(token)).toBe(true);
    expect(await system.unsubscribe.view(token)).toEqual({ ...open, unsubscribed: true });
    const at = async () =>
      (await admin.query("select id, unsubscribed_at from outside_recipients order by id")).rows;
    const [first, other] = await at();
    expect(first.unsubscribed_at).toBeInstanceOf(Date);
    expect(other.unsubscribed_at).toBeNull();
    // Again is no error, and keeps the first time.
    expect(await system.unsubscribe.stop(token)).toBe(true);
    expect((await at())[0].unsubscribed_at).toEqual(first.unsubscribed_at);
  });

  it("finds nothing for a wrong or malformed token, and stops nothing", async () => {
    const other = randomBytes(32).toString("base64url");
    for (const bad of ["", "x", `${id}_${other}`, `aaaaaaaa12345678_${secret}`, `${token}x`]) {
      expect(await system.unsubscribe.view(bad), bad).toBeNull();
      expect(await system.unsubscribe.stop(bad), bad).toBe(false);
    }
  });

  it("is out of the app role's reach, and can't be cleared by the system role either way", async () => {
    const app = new pg.Client({ connectionString: db.appUrl });
    const sys = new pg.Client({ connectionString: db.systemUrl });
    await Promise.all([app.connect(), sys.connect()]);
    try {
      await app.query("select set_config('app.workspace_id', $1, false)", [W]);
      await expect(app.query("select * from outside_recipients")).rejects.toThrow(/permission/);
      await expect(sys.query("delete from outside_recipients")).rejects.toThrow(/permission/);
      await expect(
        sys.query("update outside_recipients set address_hash = address_hash"),
      ).rejects.toThrow(/permission/);
    } finally {
      await Promise.all([app.end(), sys.end()]);
    }
  });

  it("goes with its workspace", async () => {
    await admin.query("delete from workspaces where id = $1", [W]);
    expect((await admin.query("select 1 from outside_recipients")).rowCount).toBe(0);
    expect(await system.unsubscribe.view(token)).toBeNull();
  });
});
