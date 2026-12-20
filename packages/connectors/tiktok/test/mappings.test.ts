// Every row the TikTok connector reads from the recordings is one its warehouse mapping takes, for
// both tiers: the connector's rows and the mapping's payloads are kept apart, so this ties them.
import { testContext } from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import { connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { replayTikTok, type TikTokRecording } from "./replay.ts";

const window = { from: "2026-10-10", to: "2026-12-07" };
const MAPPED = {
  account_daily: mappings.tiktokAccountDaily,
  account_followers: mappings.tiktokAccountFollowers,
  reach_day: mappings.tiktokReachDay,
} as const;

describe("TikTok rows the warehouse takes", () => {
  for (const account of [
    "-000aDemoOpenIdForTests0000000001",
    "-000aDemoOpenIdForTests0000000002",
  ]) {
    it(`maps every stream's rows for ${account.slice(-1) === "1" ? "a verified" : "a general"} account`, async () => {
      for (const stream of connector.streams) {
        const mapping = MAPPED[stream.name as keyof typeof MAPPED];
        expect(mapping?.stream, stream.name).toBe(stream.name);
        expect(mappings.windowLoaderFor("tiktok", stream.name), stream.name).toBeDefined();
        const ctx = testContext({
          config: { businessId: account },
          credentials: {
            appId: "demo-tiktok-app-id",
            appSecret: "demo-tiktok-app-secret",
            refreshToken: "demo-tt-refresh-token",
            accessToken: "demo-tt-access-token",
            openId: account,
          },
          http: replayTikTok(recordings as TikTokRecording[]),
        });
        const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
        // A general account's tier gets no reach: none to map.
        const none = account.endsWith("2") && stream.name === "reach_day";
        expect(rows.length > 0, stream.name).toBe(!none);
        for (const row of rows) {
          expect(() => mapping?.payload.parse(row), `${stream.name} ${row.date}`).not.toThrow();
        }
      }
    });
  }
});
