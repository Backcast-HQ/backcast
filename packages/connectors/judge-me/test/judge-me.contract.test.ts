import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll, beforeEach } from "vitest";
import { connector, PACING, resetListingCache } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type JudgeMeFixtures, replayJudgeMe } from "./replay.ts";

beforeAll(() => {
  PACING.intervalMs = 0;
  PACING.retryAfter429Ms = 0;
});
beforeEach(() => resetListingCache());

describeConnectorContract(connector, {
  today: "2026-12-14",
  context: () =>
    testContext({
      config: { shopDomain: fixtures.credentials.shopDomain },
      credentials: fixtures.credentials,
      http: replayJudgeMe(fixtures as unknown as JudgeMeFixtures, [], 4),
      accountTimeZone: "America/Denver",
    }),
});
