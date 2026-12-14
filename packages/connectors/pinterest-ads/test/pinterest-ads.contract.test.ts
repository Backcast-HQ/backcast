import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replayHttp } from "./replay.ts";

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { adAccountId: "549700000001" },
      credentials: {
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
        refreshToken: "demo-refresh-token",
        accessToken: "demo-access-token",
      },
      http: replayHttp(recordings as BodyRecording[]),
      accountTimeZone: "America/Denver",
    }),
});
