import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector, type Config, type Credentials } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const config: Config = { profileId: "1000000000000001" };
const credentials: Credentials = {
  clientId: "amzn1.application-oa2-client.demo",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
  region: "NA",
};

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config,
      credentials,
      http: replay(recordings as BodyRecording[]).http,
      accountTimeZone: "America/Los_Angeles",
    }),
});
