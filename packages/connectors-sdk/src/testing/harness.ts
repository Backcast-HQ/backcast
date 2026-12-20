import { describe, expect, it } from "vitest";
import { describeConnectedAccount } from "../accounts.ts";
import { defineConnector } from "../define.ts";
import { runSync } from "../runner.ts";
import type { ConnectorDefinition } from "../types.ts";
import { MemoryDestination, type LogLine } from "./memory.ts";
import type { testContext } from "./memory.ts";

type TestContext<C, K> = ReturnType<typeof testContext<C, K>>;

const instant = () => "2026-12-07T12:00:00.000Z";
const noSleep = async () => {};

function secretsIn(value: unknown): string[] {
  if (typeof value === "string") return value.length >= 6 ? [value] : [];
  if (value && typeof value === "object") return Object.values(value).flatMap(secretsIn);
  return [];
}

function leaks(logs: readonly LogLine[], secrets: readonly string[]): string[] {
  const text = JSON.stringify(logs);
  return secrets.filter((s) => text.includes(s));
}

/**
 * The contract every connector must pass. Call it from the connector's own test file with a context
 * built on recorded responses. `today` should match the recordings.
 */
export function describeConnectorContract<C, K>(
  connector: ConnectorDefinition<C, K>,
  setup: { today: string; context: () => TestContext<C, K> },
): void {
  describe(`${connector.id} connector contract`, () => {
    it("declares a valid definition", () => {
      expect(() => defineConnector(connector)).not.toThrow();
    });

    it("passes its connection check", async () => {
      expect(await connector.check(setup.context())).toEqual({ ok: true });
    });

    it.skipIf(connector.describeAccount === undefined)(
      "describes its account with an IANA zone and an ISO currency",
      async () => {
        await expect(describeConnectedAccount(connector, setup.context())).resolves.not.toBeNull();
      },
    );

    for (const stream of connector.streams) {
      describe(`stream ${stream.name}`, () => {
        it("syncs the incremental window: valid rows, inside the window, unique keys", async () => {
          const dest = new MemoryDestination();
          const ctx = setup.context();
          const result = await runSync(connector, stream.name, ctx, dest, {
            today: setup.today,
            mode: "incremental",
            state: null,
            now: instant,
            sleep: noSleep,
          });
          expect(result.error).toBeUndefined();
          expect(result.state.status).toBe("ok");
          expect(dest.rows(ctx.connectionId, stream.name).length).toBeGreaterThan(0);
        });

        it("is idempotent: the same sync twice leaves the same rows", async () => {
          const dest = new MemoryDestination();
          const opts = {
            today: setup.today,
            mode: "incremental" as const,
            state: null,
            now: instant,
            sleep: noSleep,
          };
          await runSync(connector, stream.name, setup.context(), dest, opts);
          const first = dest.snapshot();
          await runSync(connector, stream.name, setup.context(), dest, opts);
          expect(dest.snapshot()).toBe(first);
        });

        // A stream whose every pass re-reads its whole history (ADR 0047's reviews) has nothing
        // older to backfill: its incremental window already reaches backfillDays.
        const wholeHistory = stream.backfillDays === stream.restatementWindowDays;

        it.skipIf(stream.grain === "snapshot" || wholeHistory)(
          "backfills older history without overlapping what it has",
          async () => {
            const dest = new MemoryDestination();
            const ctx = setup.context();
            const base = { today: setup.today, now: instant, sleep: noSleep };
            const inc = await runSync(connector, stream.name, ctx, dest, {
              ...base,
              mode: "incremental",
              state: null,
            });
            const before = dest.rows(ctx.connectionId, stream.name).length;
            const back = await runSync(connector, stream.name, ctx, dest, {
              ...base,
              mode: "backfill",
              state: inc.state,
            });
            expect(back.error).toBeUndefined();
            const incFrom = inc.state.backfilledFrom ?? "";
            const backFrom = back.state.backfilledFrom ?? "";
            expect(backFrom < incFrom).toBe(true);
            expect(back.windows.every((w) => w.window.to < incFrom)).toBe(true);
            expect(dest.rows(ctx.connectionId, stream.name).length).toBeGreaterThanOrEqual(before);
            expect(back.windows.at(-1)?.window.from).toBe(backFrom);
          },
        );

        it.runIf(stream.grain !== "snapshot" && wholeHistory)(
          "reads its whole history every pass, so a backfill reads nothing older",
          async () => {
            const dest = new MemoryDestination();
            const ctx = setup.context();
            const base = { today: setup.today, now: instant, sleep: noSleep };
            const inc = await runSync(connector, stream.name, ctx, dest, {
              ...base,
              mode: "incremental",
              state: null,
            });
            const rows = dest.snapshot();
            const back = await runSync(connector, stream.name, ctx, dest, {
              ...base,
              mode: "backfill",
              state: inc.state,
            });
            expect(back.error).toBeUndefined();
            expect(back.windows).toEqual([]);
            expect(dest.snapshot()).toBe(rows);
          },
        );

        it("never logs credentials", async () => {
          const ctx = setup.context();
          await runSync(connector, stream.name, ctx, new MemoryDestination(), {
            today: setup.today,
            mode: "incremental",
            state: null,
            now: instant,
            sleep: noSleep,
          });
          expect(leaks(ctx.logs, secretsIn(ctx.credentials))).toEqual([]);
        });
      });
    }
  });
}
