// The update check's row (migration 0058): the system role keeps one row for the install, the app
// role can't read it, a security release's email is claimed once, and owners are found across
// every workspace, each once.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemDatabase, type SystemDatabase } from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("release check", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let system: SystemDatabase;
  let admin: pg.Client;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_release_check");
    system = systemDatabase(db.systemUrl);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  });

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await db?.drop();
  });

  it("keeps the last check in one row, and the emailed version across checks", async () => {
    expect(await system.releases.latest()).toBeNull();
    // Nothing to claim before the first check.
    expect(await system.releases.claimSecurityEmail("0.12.1")).toBe(false);

    const first = new Date("2026-12-10T06:17:00Z");
    await system.releases.save({ latestVersion: "0.12.1", securityVersion: "0.12.1" }, first);
    expect(await system.releases.latest()).toEqual({
      checkedAt: first,
      latestVersion: "0.12.1",
      securityVersion: "0.12.1",
      securityEmailedVersion: null,
    });

    expect(await system.releases.claimSecurityEmail("0.12.1")).toBe(true);
    expect(await system.releases.claimSecurityEmail("0.12.1")).toBe(false);

    const second = new Date("2026-12-11T06:17:00Z");
    await system.releases.save({ latestVersion: "0.13.0", securityVersion: "0.12.1" }, second);
    expect(await system.releases.latest()).toEqual({
      checkedAt: second,
      latestVersion: "0.13.0",
      securityVersion: "0.12.1",
      securityEmailedVersion: "0.12.1",
    });
    // A newer security release is emailed once too.
    expect(await system.releases.claimSecurityEmail("0.13.1")).toBe(true);
    // Given back when nothing went out, it can be claimed again; a stale give-back changes nothing.
    await system.releases.releaseSecurityEmail("0.13.1", "0.12.1");
    expect((await system.releases.latest())?.securityEmailedVersion).toBe("0.12.1");
    await system.releases.releaseSecurityEmail("0.13.1", null);
    expect((await system.releases.latest())?.securityEmailedVersion).toBe("0.12.1");
    expect(await system.releases.claimSecurityEmail("0.13.1")).toBe(true);
    const { rows } = await admin.query<{ n: number }>(
      "select count(*)::int as n from release_check",
    );
    expect(rows[0]?.n).toBe(1);
  });

  it("is closed to the app role", async () => {
    const app = new pg.Client({ connectionString: db.appUrl });
    await app.connect();
    try {
      await expect(app.query("select * from release_check")).rejects.toThrow(/permission denied/);
    } finally {
      await app.end();
    }
  });

  it("finds every workspace owner once, and no admins or members", async () => {
    const [w1, w2] = [randomUUID(), randomUUID()];
    const [owner, both, adminUser, member] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];
    await admin.query(
      `insert into workspaces (id, name, slug) values ($1, 'One', $3), ($2, 'Two', $4)`,
      [w1, w2, `rc-${w1.slice(0, 8)}`, `rc-${w2.slice(0, 8)}`],
    );
    await admin.query(
      `insert into users (id, email) values
         ($1, 'owner@example.com'), ($2, 'both@example.com'),
         ($3, 'admin@example.com'), ($4, 'member@example.com')`,
      [owner, both, adminUser, member],
    );
    await admin.query(
      `insert into memberships (workspace_id, user_id, role) values
         ($1, $3, 'owner'), ($1, $4, 'owner'), ($2, $4, 'owner'),
         ($2, $5, 'admin'), ($2, $6, 'member')`,
      [w1, w2, owner, both, adminUser, member],
    );
    expect(await system.releases.ownerEmails()).toEqual(["both@example.com", "owner@example.com"]);
  });
});
