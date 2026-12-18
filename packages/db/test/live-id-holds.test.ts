// Held live-id passes (ADR 0041): the daily sweep (a listing a dead worker left unfinished goes
// after a day; a held one keeps its row and loses its staged ids after a week), and releasing one.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  heldLiveIdPasses,
  releasedLiveIdPasses,
  releaseLiveIdHold,
  systemDatabase,
  type Connection,
  type SystemDatabase,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("live-id listing sweep", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;
  let system: SystemDatabase;
  const ws = [randomUUID(), randomUUID()];
  const conns = [randomUUID(), randomUUID()];

  const listing = async (i: number, startedAgo: string, held: string | null, ids: string[]) => {
    const { rows } = await admin.query<{ id: string }>(
      `insert into raw.live_id_listings (workspace_id, connection_id, stream, started_at, held_reason)
       values ($1, $2, 'deals', now() - $3::interval, $4) returning id`,
      [ws[i], conns[i], startedAgo, held],
    );
    const id = rows[0]?.id as string;
    for (const v of ids) {
      await admin.query(
        `insert into raw.live_ids (workspace_id, listing_id, id) values ($1, $2, $3)`,
        [ws[i], id, v],
      );
    }
    return id;
  };
  const count = async (sql: string, id: string) =>
    (await admin.query<{ n: number }>(sql, [id])).rows[0]?.n;
  const listingRows = (id: string) =>
    count("select count(*)::int as n from raw.live_id_listings where id = $1", id);
  const stagedRows = (id: string) =>
    count("select count(*)::int as n from raw.live_ids where listing_id = $1", id);

  beforeAll(async () => {
    db = await migratedDatabase("backcast_live_id_sweep");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
    system = systemDatabase(db.systemUrl);
    for (const i of [0, 1]) {
      const brand = randomUUID();
      await admin.query(`insert into workspaces (id, name, slug) values ($1, 'w', $2)`, [
        ws[i],
        `lis-${i}-${ws[i]?.slice(0, 8)}`,
      ]);
      await admin.query(
        `insert into brands (workspace_id, id, name, reporting_time_zone, reporting_currency)
         values ($1, $2, 'b', 'UTC', 'USD')`,
        [ws[i], brand],
      );
      await admin.query(
        `insert into connections (workspace_id, id, brand_id, provider, external_account_id, name)
         values ($1, $2, $3, 'hubspot', $4, 'c')`,
        [ws[i], conns[i], brand, `x${i}`],
      );
    }
  }, 120_000);

  afterAll(async () => {
    await system?.close();
    await admin?.end();
    await db?.drop();
  });

  it("deletes abandoned listings after a day and held ones' ids after a week, in every workspace", async () => {
    const abandoned = await listing(0, "25 hours", null, ["1", "2"]);
    const running = await listing(1, "2 hours", null, ["1"]);
    const staleHold = await listing(1, "8 days", "held", ["1", "2", "3"]);
    const freshHold = await listing(0, "3 days", "held", ["1"]);
    expect(await system.sweepLiveIdListings(new Date())).toEqual({ unfinished: 1, expired: 1 });
    expect(await listingRows(abandoned)).toBe(0);
    expect(await stagedRows(abandoned)).toBe(0);
    expect(await stagedRows(running)).toBe(1);
    // A held listing's row stays as the record of its hold.
    expect(await listingRows(staleHold)).toBe(1);
    expect(await stagedRows(staleHold)).toBe(0);
    expect(await stagedRows(freshHold)).toBe(1);
    expect(await system.sweepLiveIdListings(new Date())).toEqual({ unfinished: 0, expired: 0 });
  });

  describe("releasing a held pass", () => {
    const user = randomUUID();
    let conn: Connection;
    beforeAll(async () => {
      conn = connect(db.appUrl, { max: 2 });
      await admin.query(`insert into users (id, email) values ($1, 'owner@example.test')`, [user]);
    });
    afterAll(async () => {
      await conn?.close();
    });
    const release = (i: number, listingId: string, connectionId = conns[i] as string) =>
      conn.tenant.withWorkspace(ws[i] as string, (tx) =>
        releaseLiveIdHold(tx, { connectionId, listingId, userId: user, now: new Date() }),
      );
    const holdState = (i: number) =>
      admin.query(
        `insert into sync_state (workspace_id, connection_id, stream, live_ids_held)
         values ($1, $2, 'deals', 'held') on conflict (workspace_id, connection_id, stream)
         do update set live_ids_held = 'held'`,
        [ws[i], conns[i]],
      );

    it("records who released a held pass and when, once, within its week", async () => {
      await holdState(0);
      const held = await listing(0, "2 days", "held", ["1"]);
      expect(await release(0, held)).toEqual({ outcome: "released", stream: "deals" });
      const { rows } = await admin.query(
        "select released_by, released_at from raw.live_id_listings where id = $1",
        [held],
      );
      expect(rows[0]?.released_by).toBe(user);
      expect(rows[0]?.released_at).not.toBeNull();
      // Released already: nothing to release again.
      expect((await release(0, held)).outcome).toBe("missing");
      const passes = await conn.tenant.withWorkspace(ws[0] as string, (tx) =>
        releasedLiveIdPasses(tx, conns[0] as string, new Date()),
      );
      expect(passes.map((p) => [p.listingId, p.stale])).toEqual([[held, false]]);
    });

    it("refuses a pass over 7 days old, one not held, and one on another connection", async () => {
      const stale = await listing(0, "8 days", "held", []);
      expect((await release(0, stale)).outcome).toBe("stale");
      const unfinished = await listing(0, "1 hour", null, []);
      expect((await release(0, unfinished)).outcome).toBe("missing");
      const other = await listing(1, "1 day", "held", []);
      expect((await release(0, other, conns[1])).outcome).toBe("missing");
    });

    it("can't name another workspace's listing", async () => {
      await holdState(1);
      const theirs = await listing(1, "1 day", "held", ["1"]);
      // Workspace 0 naming workspace 1's connection and listing finds nothing under RLS.
      expect((await release(0, theirs, conns[1])).outcome).toBe("missing");
      const seen = await conn.tenant.withWorkspace(ws[0] as string, (tx) =>
        heldLiveIdPasses(tx, new Date()),
      );
      expect(seen.some((p) => p.listingId === theirs)).toBe(false);
      const { rows } = await admin.query(
        "select released_at from raw.live_id_listings where id = $1",
        [theirs],
      );
      expect(rows[0]?.released_at).toBeNull();
    });
  });
});
