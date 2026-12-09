// Time zone columns (migration 0007): every tz database name passes, offsets and blanks don't.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminUrl, migratedDatabase } from "./support.ts";

describe.runIf(adminUrl)("time zone names", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let admin: pg.Client;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_time_zones");
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  });

  afterAll(async () => {
    await admin?.end();
    await db?.drop();
  });

  const check = async (tz: string) =>
    (await admin.query<{ ok: boolean }>("select public.is_time_zone_name($1) as ok", [tz])).rows[0]
      ?.ok;

  it("accepts every zone Postgres knows by name", async () => {
    const { rows } = await admin.query<{ name: string }>(
      `select name from pg_timezone_names
       where not public.is_time_zone_name(name)
         and name not in ('EST', 'MST', 'HST', 'Factory', 'posixrules')`,
    );
    expect(rows).toEqual([]);
    for (const tz of ["GMT", "UTC", "Etc/UTC", "Etc/GMT+5", "Asia/Kolkata", "America/Chicago"]) {
      expect(await check(tz), tz).toBe(true);
    }
  });

  it("rejects abbreviations, POSIX strings, offsets, other spellings and blanks", async () => {
    for (const tz of [
      "CST",
      "PST",
      "EST",
      "MST",
      "HST",
      "Factory",
      "posixrules",
      "UTC+5",
      "EST5",
      "GMT-3",
      "-05:00",
      "+05:30",
      "utc",
      "america/chicago",
      "",
      " America/Chicago",
    ]) {
      expect(await check(tz), tz).toBe(false);
    }
  });

  it("guards the client, workspace, connection and ad fact zone columns", async () => {
    const { rows } = await admin.query<{ name: string }>(
      `select conrelid::regclass::text || '.' || conname as name from pg_constraint
       where contype = 'c' and pg_get_constraintdef(oid) like '%is_time_zone_name%'
         and conislocal
       order by 1`,
    );
    // Later tables with zone columns join this list; these must always be on it.
    expect(rows.map((r) => r.name)).toEqual(
      expect.arrayContaining([
        "clients.clients_reporting_time_zone_check",
        "connections.connections_account_time_zone_check",
        "wh.ad_campaign_daily.ad_campaign_daily_source_tz_check",
        "wh.ad_conversion_action_daily.ad_conversion_action_daily_source_tz_check",
        "workspaces.workspaces_default_time_zone_check",
      ]),
    );
  });
});
