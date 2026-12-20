import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, expect, it } from "vitest";
import { CLOCK, connector, readCalls } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type CallRailFixtures, replayCallRail } from "./replay.ts";

const recordings = fixtures as unknown as CallRailFixtures;

beforeAll(() => {
  // The recordings end on 2026-12-20: CallRail's 25 months count back from then.
  CLOCK.now = () => new Date("2026-12-20T18:00:00Z");
});

const context = () =>
  testContext({
    config: {
      accountId: "ACC0000000000000000000000000000a1",
      companyId: "COM0000000000000000000000000000c1",
      currency: "USD",
    },
    credentials: { apiKey: recordings.key },
    http: replayCallRail(recordings),
    accountTimeZone: "America/Denver",
  });

describeConnectorContract(connector, {
  today: "2026-12-20",
  context,
});

// The recorded calls' counts, read straight from the recordings, match what the sync lands: every
// inbound call that's answered and a first call is an answered first-time call (ADR 0049).
it("counts answered first-time calls as the recordings hold them", async () => {
  const inbound = (recordings.calls["ACC0000000000000000000000000000a1"] ?? []).filter(
    (c) => c.direction === "inbound",
  );
  const expected = inbound.filter((c) => c.answered === true && c.first_call === true).length;
  const rows = await readCalls(context(), { from: "2026-09-30", to: "2026-12-21" });
  const sum = (k: "answeredFirstTimeCalls" | "answeredCalls" | "firstTimeCalls") =>
    rows.reduce((n, r) => n + r[k], 0);
  expect(expected).toBeGreaterThan(0);
  expect(sum("answeredFirstTimeCalls")).toBe(expected);
  expect(sum("answeredFirstTimeCalls")).toBeLessThan(sum("answeredCalls"));
  expect(sum("answeredFirstTimeCalls")).toBeLessThan(sum("firstTimeCalls"));
});
