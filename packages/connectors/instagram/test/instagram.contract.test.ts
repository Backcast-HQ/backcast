import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type GraphRecording, replayGraph } from "./replay.ts";

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { accountId: "17841400000000001" },
      credentials: { accessToken: "demo-user-token" },
      http: replayGraph(recordings as GraphRecording[]),
      accountTimeZone: "America/Los_Angeles",
    }),
});
