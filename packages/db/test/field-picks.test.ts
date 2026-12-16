// Picked fields (ADR 0044, Stack A step 2): picks kept in step with the connection's config, their
// statuses, removal with their landed rows, the long tables' checks, and one workspace never
// seeing or changing another's picks or rows.
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FieldPickFields } from "@backcast/core";
import {
  brands,
  connect,
  connectionFieldPicks,
  connections,
  getConnectionSettings,
  listFieldPicks,
  markFieldPicksLive,
  memberships,
  pickedDaily,
  pickedRecordFields,
  postgresError,
  recordPickCatalog,
  removeFieldPick,
  saveFieldPick,
  setFieldPickPaused,
  syncState,
  users,
  workspaces,
  type Connection,
  type ScopedTx,
} from "../src/index.ts";
import { adminUrl, migratedDatabase } from "./support.ts";

const A = randomUUID();
const B = randomUUID();
const userA = randomUUID();
const brandA = randomUUID();
const brandB = randomUUID();
const connA = randomUUID();
const connA2 = randomUUID();
const connB = randomUUID();

const FORM_KEY = "ga4.custom_event.form_id";
const formField = {
  id: "customEvent:form_id",
  kind: "dimension" as const,
  family: "event",
  label: "Form ID",
  key: FORM_KEY,
};
const formId: FieldPickFields = [formField];
const quote: FieldPickFields = [
  {
    id: "customEvent:quote_value",
    kind: "metric",
    family: "event",
    label: "Quote value",
    type: "amount",
    aggregation: "sum",
    key: "field.custom_event.quote_value@ga4",
  },
];
const combo: FieldPickFields = [
  formField,
  { id: "pagePath", kind: "dimension", family: "event", label: "Page", key: "ga4.page_path" },
];

const row = (
  workspaceId: string,
  connectionId: string,
  over: Partial<typeof pickedDaily.$inferInsert> = {},
): typeof pickedDaily.$inferInsert => ({
  workspaceId,
  connectionId,
  date: "2026-12-01",
  period: "day",
  pickKey: "customEvent:form_id",
  dims: { "customEvent:form_id": "contact" },
  dimsKey: "0123456789abcdef0123456789abcdef",
  metric: "eventCount",
  amount: "12",
  sourceTz: "America/Denver",
  runId: randomUUID(),
  ...over,
});

async function failure(promise: Promise<unknown>) {
  return postgresError(
    await promise.then(
      () => undefined,
      (e: unknown) => e,
    ),
  );
}

describe.runIf(adminUrl)("picked fields", () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;
  let conn: Connection;
  let raw: pg.Client;
  const inA = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(A, fn);
  const inB = <T>(fn: (tx: ScopedTx) => Promise<T>) => conn.tenant.withWorkspace(B, fn);
  const configOf = async (id: string, brand = brandA) =>
    (await inA((tx) => getConnectionSettings(tx, brand, id)))?.config;

  beforeAll(async () => {
    db = await migratedDatabase("backcast_field_picks");
    conn = connect(db.appUrl, { max: 4 });
    raw = new pg.Client({ connectionString: db.appUrl });
    await raw.connect();
    await conn.tenant.withUser(userA, (tx) =>
      tx.insert(users).values({ id: userA, email: "picks-a@example.com" }),
    );
    for (const [ws, slug, brand, ids] of [
      [A, "alpha", brandA, [connA, connA2]],
      [B, "bravo", brandB, [connB]],
    ] as const) {
      await conn.tenant.withWorkspace(ws, async (tx) => {
        await tx.insert(workspaces).values({ id: ws, name: slug, slug });
        await tx.insert(brands).values({
          workspaceId: ws,
          id: brand,
          name: slug,
          reportingTimeZone: "UTC",
          reportingCurrency: "USD",
        });
        for (const [i, id] of ids.entries()) {
          await tx.insert(connections).values({
            workspaceId: ws,
            id,
            brandId: brand,
            provider: "ga4",
            externalAccountId: `${slug}-${i}`,
            name: slug,
            config: { propertyId: `${i}` },
          });
        }
      });
      await conn.tenant.withWorkspace(ws, (tx) =>
        tx.execute(
          sql`select ensure_month_partitions('wh.picked_daily'::regclass, '2026-11-01', '2026-12-31')`,
        ),
      );
    }
    await inA((tx) =>
      tx.insert(memberships).values({ workspaceId: A, userId: userA, role: "admin" }),
    );
    await inB((tx) =>
      saveFieldPick(tx, brandB, {
        connectionId: connB,
        pickKey: "customEvent:form_id",
        fields: formId,
        pickedBy: null,
      }),
    );
    await inB((tx) => tx.insert(pickedDaily).values(row(B, connB)));
  });

  afterAll(async () => {
    await raw?.end();
    await conn?.close();
    await db?.drop();
  });

  it("saves a pick and lists it in the connection's config, without Backcast's keys", async () => {
    await inA((tx) =>
      tx.insert(syncState).values({
        workspaceId: A,
        connectionId: connA,
        stream: "events_daily",
        cursor: "kept",
      }),
    );
    const resets: string[][] = [];
    expect(
      await inA((tx) =>
        saveFieldPick(
          tx,
          brandA,
          {
            connectionId: connA,
            pickKey: "customEvent:form_id",
            fields: formId,
            overlaps: ["sessions"],
            familyMetrics: { event_count: "eventCount", key_events: "keyEvents" },
            pickedBy: userA,
          },
          { resetStreams: (before, after) => (resets.push(Object.keys(after)), []) },
        ),
      ),
    ).toBe(true);
    expect(resets).toEqual([["propertyId", "picks"]]);
    expect(await configOf(connA)).toEqual({
      propertyId: "0",
      picks: [
        {
          key: "customEvent:form_id",
          fields: [
            { id: "customEvent:form_id", kind: "dimension", family: "event", label: "Form ID" },
          ],
          overlaps: ["sessions"],
        },
      ],
    });
    // The connector said a pick resets nothing, so the standard stream keeps its state.
    const [state] = await inA((tx) =>
      tx.select().from(syncState).where(eq(syncState.connectionId, connA)),
    );
    expect(state?.cursor).toBe("kept");
    const [pick] = await inA((tx) => listFieldPicks(tx, brandA));
    expect(pick).toMatchObject({
      connectionId: connA,
      key: "ga4.custom_event.form_id",
      status: "backfilling",
      pickedBy: userA,
      cadenceHours: null,
      // Its family's metrics by their catalog keys, kept for queries, never in the config.
      familyMetrics: { event_count: "eventCount", key_events: "keyEvents" },
    });
  });

  it("keeps a combination's keys on its fields, with none of its own", async () => {
    await inA((tx) =>
      saveFieldPick(tx, brandA, {
        connectionId: connA2,
        pickKey: "customEvent:form_id|pagePath",
        fields: combo,
        cadenceHours: 6,
        pickedBy: userA,
      }),
    );
    const picks = await inA((tx) => listFieldPicks(tx, brandA));
    expect(picks.find((p) => p.connectionId === connA2)).toMatchObject({
      key: null,
      cadenceHours: 6,
      familyMetrics: {},
    });
    expect((await configOf(connA2))?.picks).toEqual([
      expect.objectContaining({ key: "customEvent:form_id|pagePath", cadenceHours: 6 }),
    ]);
  });

  it("pauses a pick out of the config and resumes it, backfilling", async () => {
    await inA((tx) =>
      saveFieldPick(tx, brandA, {
        connectionId: connA,
        pickKey: "customEvent:quote_value",
        fields: quote,
        pickedBy: userA,
      }),
    );
    const keys = async () =>
      ((await configOf(connA))?.picks as { key: string }[]).map((p) => p.key).sort();
    expect(await keys()).toEqual(["customEvent:form_id", "customEvent:quote_value"]);
    expect(
      await inA((tx) => setFieldPickPaused(tx, brandA, connA, "customEvent:quote_value", true)),
    ).toBe(true);
    expect(await keys()).toEqual(["customEvent:form_id"]);
    await inA((tx) => setFieldPickPaused(tx, brandA, connA, "customEvent:quote_value", false));
    expect(await keys()).toEqual(["customEvent:form_id", "customEvent:quote_value"]);
    expect(
      (await inA((tx) => listFieldPicks(tx, brandA))).find(
        (p) => p.pickKey === "customEvent:quote_value",
      )?.status,
    ).toBe("backfilling");
    expect(await inA((tx) => setFieldPickPaused(tx, brandA, connA, "nope", true))).toBe(false);
  });

  it("records a catalog read: missing since the first day it's gone, back when it returns", async () => {
    const statusOf = async (key: string) =>
      (await inA((tx) => listFieldPicks(tx, brandA))).find((p) => p.pickKey === key);
    await inA((tx) => markFieldPicksLive(tx, connA, ["customEvent:form_id"]));
    expect((await statusOf("customEvent:form_id"))?.status).toBe("live");
    const first = new Date("2026-12-03T00:00:00Z");
    await inA((tx) =>
      recordPickCatalog(tx, connA, {
        seen: ["customEvent:quote_value"],
        missing: ["customEvent:form_id"],
        at: first,
      }),
    );
    await inA((tx) =>
      recordPickCatalog(tx, connA, {
        seen: [],
        missing: ["customEvent:form_id"],
        at: new Date("2026-12-04T00:00:00Z"),
      }),
    );
    expect(await statusOf("customEvent:form_id")).toMatchObject({
      status: "missing",
      missingSince: first,
    });
    // Still in config: the picked read skips it until it's back.
    expect(((await configOf(connA))?.picks as unknown[]).length).toBe(2);
    await inA((tx) =>
      recordPickCatalog(tx, connA, {
        seen: ["customEvent:form_id"],
        missing: [],
        at: new Date("2026-12-05T00:00:00Z"),
      }),
    );
    expect(await statusOf("customEvent:form_id")).toMatchObject({
      status: "backfilling",
      missingSince: null,
    });
  });

  it("removes a pick with its landed rows, leaving other picks' rows", async () => {
    await inA((tx) =>
      tx.insert(pickedDaily).values([
        row(A, connA),
        row(A, connA, {
          pickKey: "customEvent:quote_value",
          metric: "customEvent:quote_value",
          currency: "USD",
        }),
      ]),
    );
    expect(await inA((tx) => removeFieldPick(tx, brandA, connA, "customEvent:quote_value"))).toBe(
      true,
    );
    const left = await inA((tx) => tx.select().from(pickedDaily));
    expect(left.map((r) => r.pickKey)).toEqual(["customEvent:form_id"]);
    expect(((await configOf(connA))?.picks as { key: string }[]).map((p) => p.key)).toEqual([
      "customEvent:form_id",
    ]);
    expect(await inA((tx) => removeFieldPick(tx, brandA, connA, "customEvent:quote_value"))).toBe(
      false,
    );
  });

  it("never reads or changes another workspace's or brand's picks", async () => {
    expect((await inA((tx) => listFieldPicks(tx, brandB))).length).toBe(0);
    expect(
      await inA((tx) =>
        saveFieldPick(tx, brandA, {
          connectionId: connB,
          pickKey: "x",
          fields: formId,
          pickedBy: null,
        }),
      ),
    ).toBe(false);
    expect(
      await inA((tx) =>
        saveFieldPick(tx, brandB, {
          connectionId: connB,
          pickKey: "x",
          fields: formId,
          pickedBy: null,
        }),
      ),
    ).toBe(false);
    expect(
      await inA((tx) => setFieldPickPaused(tx, brandB, connB, "customEvent:form_id", true)),
    ).toBe(false);
    expect(await inA((tx) => removeFieldPick(tx, brandB, connB, "customEvent:form_id"))).toBe(
      false,
    );
    await inA((tx) =>
      recordPickCatalog(tx, connB, { seen: [], missing: ["customEvent:form_id"], at: new Date() }),
    );
    expect((await inB((tx) => listFieldPicks(tx, brandB)))[0]?.status).toBe("backfilling");
    expect(await inB((tx) => tx.select().from(pickedDaily))).toHaveLength(1);
    // Nor write rows into it, in any of the three tables.
    expect(
      (
        await failure(
          inA((tx) =>
            tx.insert(connectionFieldPicks).values({
              workspaceId: B,
              connectionId: connB,
              pickKey: "y",
              fields: formId,
              key: FORM_KEY,
            }),
          ),
        )
      )?.code,
    ).toBe("42501");
    expect(
      (
        await failure(
          inA((tx) => tx.insert(pickedDaily).values(row(B, connB, { date: "2026-12-02" }))),
        )
      )?.code,
    ).toBe("42501");
    expect(
      (
        await failure(
          inA((tx) => tx.insert(pickedDaily).values(row(A, connB, { date: "2026-12-02" }))),
        )
      )?.code,
    ).toBe("23503");
    expect(
      (
        await failure(
          inA((tx) =>
            tx.insert(pickedRecordFields).values({
              workspaceId: B,
              connectionId: connB,
              stream: "orders",
              recordId: "1",
              field: "tags",
              textValue: "x",
              runId: randomUUID(),
            }),
          ),
        )
      )?.code,
    ).toBe("42501");
    // Nothing at all with no workspace set.
    expect((await raw.query("select * from connection_field_picks")).rows).toEqual([]);
    expect((await raw.query("select * from wh.picked_daily")).rows).toEqual([]);
  });

  it("keeps the long tables' rules: no zeros, periods on their first day, currencies on amounts", async () => {
    for (const bad of [
      { amount: "0" },
      { period: "week" as const, date: "2026-12-02" },
      { period: "month" as const, date: "2026-12-02" },
      { dimsKey: "not-a-hash" },
      { currency: "usd" },
      { sourceTz: "+01:00" },
    ]) {
      expect(
        (
          await failure(
            inA((tx) =>
              tx.insert(pickedDaily).values(row(A, connA, { date: "2026-12-07", ...bad })),
            ),
          )
        )?.code,
      ).toBe("23514");
    }
    await inA((tx) =>
      tx
        .insert(pickedDaily)
        .values([
          row(A, connA, { period: "week", date: "2026-11-30", metric: "activeUsers" }),
          row(A, connA, { period: "month", date: "2026-11-01", metric: "activeUsers" }),
        ]),
    );
    const record = {
      workspaceId: A,
      connectionId: connA,
      stream: "orders",
      recordId: "order-1",
      field: "tags",
      runId: randomUUID(),
    };
    expect(
      (
        await failure(
          inA((tx) =>
            tx.insert(pickedRecordFields).values({ ...record, textValue: "x", amount: "1" }),
          ),
        )
      )?.code,
    ).toBe("23514");
    expect(
      (
        await failure(
          inA((tx) =>
            tx.insert(pickedRecordFields).values({ ...record, textValue: "x", currency: "USD" }),
          ),
        )
      )?.code,
    ).toBe("23514");
    await inA((tx) => tx.insert(pickedRecordFields).values({ ...record, textValue: "wholesale" }));
    expect(await inA((tx) => tx.select().from(pickedRecordFields))).toHaveLength(1);
  });

  it("keeps a pick's shape: a one-field pick has its key, a combination none, statuses known", async () => {
    const base = { workspaceId: A, connectionId: connA, pickKey: "z", fields: formId };
    for (const bad of [
      { key: null },
      { key: "web.page_title", fields: combo },
      { key: "Not A Key" },
      { key: FORM_KEY, status: "deleted" as never },
      { key: FORM_KEY, cadenceHours: 3 },
      { key: FORM_KEY, status: "missing" as const },
    ]) {
      expect(
        (await failure(inA((tx) => tx.insert(connectionFieldPicks).values({ ...base, ...bad }))))
          ?.code,
      ).toBe("23514");
    }
  });
});
