import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, beforeEach } from "vitest";
import { connector, PACING, resetListingCache } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type OkendoFixtures, replayOkendo } from "./replay.ts";

beforeAll(() => {
  PACING.intervalMs = 0;
  PACING.retryAfter429Ms = 0;
});
beforeEach(() => resetListingCache());

describeConnectorContract(connector, {
  today: "2026-12-14",
  context: () =>
    testContext({
      config: { storeId: fixtures.credentials.userId },
      credentials: fixtures.credentials,
      http: replayOkendo(fixtures as unknown as OkendoFixtures, [], 3),
      accountTimeZone: "America/Denver",
    }),
});
