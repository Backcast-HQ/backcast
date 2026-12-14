import {
  describeConnectorContract,
  type Recording,
  recordedHttp,
  testContext,
} from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { advertiserId: "7000000000000000001" },
      credentials: {
        accessToken: "demo-access-token",
        appId: "demo-app-id",
        appSecret: "demo-app-secret",
      },
      http: recordedHttp(recordings as Recording[]),
      accountTimeZone: "America/Denver",
    }),
});
