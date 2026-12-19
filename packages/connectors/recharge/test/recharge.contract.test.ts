import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll } from "vitest";
import { connector, PACING } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type RechargeFixtures, replayRecharge } from "./replay.ts";

beforeAll(() => {
  PACING.intervalMs = 0;
  PACING.retryAfter429Ms = 0;
});

describeConnectorContract(connector, {
  today: "2026-12-14",
  context: () =>
    testContext({
      config: { storeId: "90001" },
      credentials: { apiToken: "demo-recharge-token" },
      http: replayRecharge(fixtures as unknown as RechargeFixtures),
      accountTimeZone: "America/New_York",
    }),
});
