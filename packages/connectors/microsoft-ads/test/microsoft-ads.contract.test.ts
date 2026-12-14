import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector, type Config, type Credentials } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type Fixtures, replay } from "./replay.ts";

const config: Config = { accountId: "130000001", customerId: "920000002" };
const credentials: Credentials = {
  clientId: "demo-client-id",
  clientSecret: "demo-client-secret",
  developerToken: "demo-developer-token",
  refreshToken: "demo-refresh-token",
  accessToken: "demo-access-token",
};

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config,
      credentials,
      http: replay(recordings as Fixtures).http,
      accountTimeZone: "America/Chicago",
    }),
});
