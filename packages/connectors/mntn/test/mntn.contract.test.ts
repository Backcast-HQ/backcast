import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type MntnRecording, replayMntn } from "./replay.ts";

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { advertiserId: "12345" },
      credentials: { apiKey: "demo-mntn-key" },
      http: replayMntn(recordings as MntnRecording[]),
      accountTimeZone: "America/New_York",
    }),
});
