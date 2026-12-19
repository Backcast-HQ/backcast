import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type LinkedInRecording, replayLinkedIn } from "./replay.ts";

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { organizationId: "10000001" },
      credentials: {
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
        refreshToken: "demo-refresh-token",
        accessToken: "demo-access-token",
      },
      http: replayLinkedIn(recordings as LinkedInRecording[]),
    }),
});
