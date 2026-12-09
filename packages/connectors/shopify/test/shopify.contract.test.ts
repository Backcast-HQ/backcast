import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type BodyRecording, replay } from "./replay.ts";

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { shop: "demo-shop.myshopify.com" },
      credentials: { shop: "demo-shop.myshopify.com", accessToken: "demo-shop-token" },
      http: replay(recordings as BodyRecording[]).http,
      accountTimeZone: "America/Denver",
    }),
});
