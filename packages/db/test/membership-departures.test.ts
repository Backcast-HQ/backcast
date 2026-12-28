// Who left a workspace (migration 0128, ADR 0064): noted as their membership ends, in the same
// transaction, so the workspace's identity provider can't add them back. What the provider then does
// is in packages/auth/test/provider-accounts.test.ts and apps/web/test/sso.test.ts.
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  connect,
  createInvitation,
  removeMember,
  systemDatabase,
  withMember,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const REPO = fileURLToPath(new URL("../../..", import.meta.url));

/** Every source file that ships, tests left out. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return /^(node_modules|\.next|dist|test|e2e.*|test-results)$/.test(entry.name)
        ? []
        : sources(path);
    }
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The files that ship with a statement that deletes from a table, by its name in the schema. */
const deleting = (table: string): string[] =>
  ["apps", "packages"]
    .flatMap((dir) => sources(join(REPO, dir)))
    .filter((path) =>
      new RegExp(`\\.delete\\(\\s*${table}\\s*\\)|delete from (public\\.)?${table}\\b`, "i").test(
        readFileSync(path, "utf8"),
      ),
    )
    .map((path) => path.slice(REPO.length));

it("has one place that ends a membership while its workspace goes on", () => {
  // Another way out has to record the departure too, as removeMember does.
  expect(deleting("memberships")).toEqual(["packages/db/src/team.ts"]);
});

it("keeps every invitation while its workspace goes on", () => {
  // The latest one says what an identity provider's sign-in may give (sso-sign-in.ts). Without it,
  // someone held to a brand, or refused, would be someone never invited, with the default role.
  expect(deleting("invitations")).toEqual([]);
});

describe.runIf(adminUrl)("leaving a workspace", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let conn: Connection;
  let system: SystemDatabase;
  const [A, B] = [randomUUID(), randomUUID()];
  const [owner, member] = [randomUUID(), randomUUID()];
  const left = async () =>
    (await admin.query("select workspace_id, email from membership_departures")).rows;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_departures");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    conn = connect(db.appUrl);
    system = systemDatabase(db.systemUrl);
    await admin.query(
      "insert into workspaces (id, name, slug) values ($1, 'A', 'dep-a'), ($2, 'B', 'dep-b')",
      [A, B],
    );
  }, 120_000);
  afterAll(async () => {
    await conn?.close();
    await system?.close();
    await admin?.end();
    await db?.drop();
  });
  beforeEach(async () => {
    await admin.query("delete from membership_departures");
    await admin.query("delete from invitations");
    await admin.query("delete from users");
    await admin.query(
      "insert into users (id, email) values ($1, 'owner@a.example'), ($2, 'ada@a.example')",
      [owner, member],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role)
       values ($1, $3, 'owner'), ($1, $4, 'member'), ($2, $4, 'owner')`,
      [A, B, owner, member],
    );
  });

  it("is noted for that workspace, whether they leave or are removed", async () => {
    await withMember(conn.tenant, member, A, (tx) => removeMember(tx, member));
    expect(await left()).toEqual([{ workspace_id: A, email: "ada@a.example" }]);
    await admin.query("delete from membership_departures");
    await admin.query("insert into memberships values ($1, $2, 'member')", [A, member]);
    await withMember(conn.tenant, owner, A, (tx) => removeMember(tx, member));
    expect(await left()).toEqual([{ workspace_id: A, email: "ada@a.example" }]);
    // Someone who wasn't in it left nothing.
    await withMember(conn.tenant, owner, A, (tx) => removeMember(tx, randomUUID()));
    expect(await left()).toHaveLength(1);
  });

  it("isn't noted when the removal is undone", async () => {
    const undone = withMember(conn.tenant, owner, A, async (tx) => {
      await removeMember(tx, member);
      throw new Error("undo");
    });
    await expect(undone).rejects.toThrow("undo");
    expect(await left()).toEqual([]);
    expect(
      (await admin.query("select 1 from memberships where user_id = $1", [member])).rowCount,
    ).toBe(2);
  });

  it("is forgotten when they join again by an invitation's link", async () => {
    await withMember(conn.tenant, owner, A, (tx) => removeMember(tx, member));
    const email = "ada@a.example";
    const { token } = await withMember(conn.tenant, owner, A, (tx) =>
      createInvitation(tx, { workspaceId: A, email, role: "member", invitedBy: owner }),
    );
    expect(await system.acceptInvitation(token, { id: member, email })).toMatchObject({ ok: true });
    expect(await left()).toEqual([]);
  });

  it("goes with the workspace, and outlasts the account", async () => {
    await withMember(conn.tenant, member, A, (tx) => removeMember(tx, member));
    await admin.query("delete from users where id = $1", [member]);
    expect(await left()).toHaveLength(1);
    await admin.query("begin");
    await admin.query("delete from workspaces where id = $1", [A]);
    expect(await left()).toEqual([]);
    await admin.query("rollback");
  });

  it("lets the app role note one for its own workspace, and read or change none", async () => {
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      for (const sql of [
        "select 1 from membership_departures",
        "delete from membership_departures",
        `insert into membership_departures (workspace_id, email) values ('${A}', 'x@a.example')`,
      ]) {
        await expect(app.query(sql), sql).rejects.toMatchObject({ code: "42501" });
      }
      // With no workspace set there's nothing to note one for.
      await expect(app.query("select record_departure('x@a.example')")).rejects.toThrow();
      await app.query("select set_config('app.workspace_id', $1, false)", [B]);
      await app.query("select record_departure('X@a.example')");
      expect(await left()).toEqual([{ workspace_id: B, email: "x@a.example" }]);
    } finally {
      await app.end();
    }
  });
});
