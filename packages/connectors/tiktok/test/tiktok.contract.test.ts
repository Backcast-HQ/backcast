import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { replayTikTok, type TikTokRecording } from "./replay.ts";

const ACCOUNT = "-000aDemoOpenIdForTests0000000001";

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { businessId: ACCOUNT },
      credentials: {
        appId: "demo-tiktok-app-id",
        appSecret: "demo-tiktok-app-secret",
        refreshToken: "demo-tt-refresh-token",
        accessToken: "demo-tt-access-token",
        openId: ACCOUNT,
      },
      http: replayTikTok(recordings as TikTokRecording[]),
    }),
});
