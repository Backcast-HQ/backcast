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
      config: { adAccountId: "act_1234567890" },
      credentials: { accessToken: "demo-access-token" },
      http: recordedHttp(recordings as Recording[]),
      accountTimeZone: "America/Denver",
    }),
});
