import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll } from "vitest";
import { CLOCK, connector } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type SkioFixtures, replaySkio } from "./replay.ts";

const recordings = fixtures as unknown as SkioFixtures;

beforeAll(() => {
  // The fixtures end on 2026-12-19.
  CLOCK.now = () => new Date("2026-12-20T18:00:00Z");
});

describeConnectorContract(connector, {
  today: "2026-12-20",
  context: () =>
    testContext({
      config: { siteId: "5a1e0000-0000-4000-8000-000000000001" },
      credentials: { apiToken: recordings.token },
      http: replaySkio(recordings),
      accountTimeZone: "America/New_York",
    }),
});
