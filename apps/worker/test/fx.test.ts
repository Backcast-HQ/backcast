// The FX job against a real database and pg-boss, with the ECB faked: the first run fills
// history, later runs read the recent file, rates are replaced not duplicated, and a bad or
// failed download writes nothing.
import { jobQueue, systemDatabase, type SystemDatabase } from "@backcast/db";
import { adminUrl, migratedDatabase } from "@backcast/db/testing";
import { ECB_HISTORY_URL, ECB_RECENT_URL } from "@backcast/warehouse";
import pg from "pg";
import type { PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fxEnabled, FX_HISTORY_FROM, refreshFx, startFx } from "../src/fx.ts";

// The ECB's file format with made-up rates.
const sample = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
  <Cube>
    <Cube time="2026-03-09"><Cube currency="USD" rate="1.0900"/><Cube currency="GBP" rate="0.8550"/></Cube>
    <Cube time="2026-03-06"><Cube currency="USD" rate="1.0850"/><Cube currency="GBP" rate="0.8500"/></Cube>
  </Cube>
</gesmes:Envelope>
`;
const quiet = { info: () => {} };
const never = new AbortController().signal;

function fakeEcb(body: string | (() => Response) = sample) {
  const urls: string[] = [];
  const fetchFn = (async (input: string | URL | Request) => {
    urls.push(String(input));
    return typeof body === "function" ? body() : new Response(body, { status: 200 });
  }) as typeof fetch;
  return { urls, fetch: fetchFn };
}

describe("fxEnabled", () => {
  it("is on unless set to off, and refuses anything else", () => {
    expect(fxEnabled(undefined)).toBe(true);
    expect(fxEnabled("on")).toBe(true);
    expect(fxEnabled("off")).toBe(false);
    expect(() => fxEnabled("no")).toThrow(/BACKCAST_FX/);
  });
});

describe.runIf(adminUrl)("fx rates job", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let system: SystemDatabase;
  let admin: pg.Client;
  const now = () => new Date("2026-03-10T18:00:00Z");
  const rates = async () =>
    (
      await admin.query<{ date: string; quote: string; rate: string }>(
        `select date::text, quote, rate::text from wh.fx_rates order by date, quote`,
      )
    ).rows;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_worker_fx", { jobs: true });
    system = systemDatabase(db.systemUrl);
    admin = new pg.Client({ connectionString: db.url });
    await admin.connect();
  }, 120_000);

  afterAll(async () => {
    await admin?.end();
    await system?.close();
    await db?.drop();
  });

  it("fills from history on the first run, through today", async () => {
    const ecb = fakeEcb();
    const written = await refreshFx({ boss: {} as PgBoss, system, log: quiet, now, ...ecb }, never);
    expect(ecb.urls).toEqual([ECB_HISTORY_URL]);
    const rows = await rates();
    expect(written).toBe(rows.length);
    expect(rows.filter((r) => r.quote === "USD").map((r) => r.date)).toEqual([
      "2026-03-06",
      "2026-03-07",
      "2026-03-08",
      "2026-03-09",
      "2026-03-10",
    ]);
    expect(FX_HISTORY_FROM < "2026-03-06").toBe(true);
    // The 10th is carried until the ECB publishes it; the last published day is the 9th.
    expect(await system.fxRatesThrough("ecb")).toBe("2026-03-09");
  });

  it("reads the recent file once history is in, replacing rates rather than adding rows", async () => {
    const before = (await rates()).length;
    const ecb = fakeEcb(sample.replace('rate="1.0900"', 'rate="1.1000"'));
    await refreshFx({ boss: {} as PgBoss, system, log: quiet, now, ...ecb }, never);
    expect(ecb.urls).toEqual([ECB_RECENT_URL]);
    const after = await rates();
    expect(after).toHaveLength(before);
    expect(after.find((r) => r.date === "2026-03-10" && r.quote === "USD")?.rate).toBe(
      "1.1000000000",
    );
  });

  it("writes nothing when the download fails or isn't the ECB's file", async () => {
    const before = await rates();
    for (const body of [
      () => new Response("down", { status: 503 }),
      () => new Response("<html>maintenance</html>", { status: 200 }),
      () => new Response(sample.slice(0, 200), { status: 200 }),
    ]) {
      const ecb = fakeEcb(body);
      await expect(
        refreshFx({ boss: {} as PgBoss, system, log: quiet, now, ...ecb }, never),
      ).rejects.toThrow(/ECB/);
    }
    expect(await rates()).toEqual(before);
  });

  it("queues a run at start when rates are behind, and the job fills them", async () => {
    await admin.query("delete from wh.fx_rates");
    const boss: PgBoss = jobQueue(db.appUrl, { schedule: true });
    boss.on("error", () => {});
    await boss.start();
    try {
      await startFx({ boss, system, log: quiet, now, ...fakeEcb() });
      for (let i = 0; i < 60 && (await rates()).length === 0; i++) {
        await new Promise((r) => setTimeout(r, 500));
      }
      expect((await rates()).length).toBeGreaterThan(0);
    } finally {
      await boss.stop({ graceful: false, close: true });
    }
  }, 60_000);
});
