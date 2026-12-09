import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector, type Config, type Credentials } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

const config: Config = { customerId: "1234567890" };
const credentials: Credentials = {
  clientId: "demo-client-id.apps.example",
  clientSecret: "demo-client-secret",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
  developerToken: "demo-developer-token",
};

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config,
      credentials,
      http: replay(recordings as BodyRecording[]).http,
      accountTimeZone: "America/Chicago",
    }),
});
