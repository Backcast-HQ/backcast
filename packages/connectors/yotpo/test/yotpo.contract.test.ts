import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, beforeEach } from "vitest";
import { connector, PACING, resetListingCache } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { replayYotpo, type YotpoFixtures } from "./replay.ts";

beforeAll(() => {
  PACING.intervalMs = 0;
  PACING.retryAfter429Ms = 0;
});
beforeEach(() => resetListingCache());

describeConnectorContract(connector, {
  today: "2026-12-14",
  context: () =>
    testContext({
      config: { storeId: fixtures.credentials.storeId },
      credentials: fixtures.credentials,
      http: replayYotpo(fixtures as unknown as YotpoFixtures),
      accountTimeZone: "America/Denver",
    }),
});
