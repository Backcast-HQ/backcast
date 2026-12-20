import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type PinterestRecording, replayPinterest } from "./replay.ts";

const credentials = {
  clientId: "demo-pinterest-app-id",
  clientSecret: "demo-pinterest-app-secret",
  refreshToken: "demo-pinterest-refresh-token",
  accessToken: "demo-pinterest-access-token",
};

// The login's own profile, and a profile read through an ad account it owns.
for (const config of [
  { profileId: "1000000000001" },
  { profileId: "1000000000002", adAccountId: "549000000002" },
]) {
  describeConnectorContract(connector, {
    today: "2026-12-07",
    context: () =>
      testContext({
        config,
        credentials,
        http: replayPinterest(recordings as PinterestRecording[]),
      }),
  });
}
