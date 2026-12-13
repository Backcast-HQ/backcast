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
      config: { accountId: "4821" },
      credentials: { email: "api+demo@example.com", apiKey: "demo-secret-key" },
      http: recordedHttp(recordings as Recording[]),
    }),
});
