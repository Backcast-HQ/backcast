import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { attentiveConnector } from "../src/index.ts";
import { CONFIG, CREDENTIALS, fixtureFeed, noHttp } from "./fixture-feed.ts";

// The fixture files run from 2026-12-08 to 2026-12-19, the last night's files before today.
describeConnectorContract(attentiveConnector(fixtureFeed()), {
  today: "2026-12-20",
  context: () =>
    testContext({
      config: CONFIG,
      credentials: CREDENTIALS,
      http: noHttp,
      accountTimeZone: "America/Denver",
    }),
});
