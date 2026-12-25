import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { expect, it } from "vitest";
import { connector, readActions } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type ImpactFixtures, replayImpact } from "./replay.ts";

const recordings = fixtures as unknown as ImpactFixtures;

const context = () =>
  testContext({
    config: { accountSid: recordings.accountSid },
    credentials: { accountSid: recordings.accountSid, authToken: recordings.authToken },
    http: replayImpact(recordings),
    accountTimeZone: "America/Denver",
  });

describeConnectorContract(connector, {
  today: "2026-12-20",
  context,
});

// The recorded actions, read straight from the recordings, match what the sync lands: every
// action once, in its state, its amounts summed exactly (ADR 0056).
it("counts every recorded action once, by state, with exact sums", async () => {
  const all = Object.values(recordings.actions).flat();
  const rows = await readActions(context(), { from: "2026-08-31", to: "2026-12-21" });
  const byState = (state: string) =>
    rows.filter((r) => r.state === state).reduce((n, r) => n + r.actions, 0);
  for (const state of ["pending", "approved", "reversed"]) {
    const expected = all.filter((a) => String(a.State).toLowerCase() === state).length;
    expect(expected, state).toBeGreaterThan(0);
    expect(byState(state), state).toBe(expected);
  }
  // Cents, summed as integers, match the rows' exact decimal sums.
  const cents = (v: unknown) => Math.round(Number(v) * 100);
  const usd = all.filter((a) => a.Currency === "USD");
  const rowCents = rows
    .filter((r) => r.currency === "USD")
    .reduce((n, r) => n + cents(r.saleAmount), 0);
  expect(rowCents).toBe(usd.reduce((n, a) => n + cents(a.Amount), 0));
});
