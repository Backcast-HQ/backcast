import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeAll } from "vitest";
import { CLOCK, connector } from "../src/index.ts";
import fixtures from "./fixtures/recordings.json";
import { type OmnisendFixtures, replayOmnisend } from "./replay.ts";

const recordings = fixtures as unknown as OmnisendFixtures;

beforeAll(() => {
  // The fixtures end on 2026-12-20.
  CLOCK.now = () => new Date("2026-12-20T18:00:00Z");
});

describeConnectorContract(connector, {
  today: "2026-12-20",
  context: () =>
    testContext({
      config: { brandId: "000000000000000000000b01" },
      credentials: { apiKey: recordings.key },
      http: replayOmnisend(recordings),
      accountTimeZone: "America/Denver",
    }),
});
