// Every row the Pinterest connector reads from the recordings is one its warehouse mapping takes,
// for the login's own profile and one read through an ad account: the connector's rows and the
// mapping's payloads are kept apart, so this ties them.
import { testContext } from "@backcast/connectors-sdk/testing";
import { mappings } from "@backcast/warehouse";
import { describe, expect, it } from "vitest";
import { type Config, connector } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { type PinterestRecording, replayPinterest } from "./replay.ts";

const MAPPED = {
  profile_daily: mappings.pinterestProfileDaily,
  profile_followers: mappings.pinterestProfileFollowers,
} as const;

describe("Pinterest rows the warehouse takes", () => {
  const configs: Config[] = [
    { profileId: "1000000000001" },
    { profileId: "1000000000002", adAccountId: "549000000002" },
  ];
  for (const config of configs) {
    it(`maps every stream's rows for profile ${config.profileId}`, async () => {
      for (const stream of connector.streams) {
        const mapping = MAPPED[stream.name as keyof typeof MAPPED];
        expect(mapping?.stream, stream.name).toBe(stream.name);
        expect(mappings.windowLoaderFor("pinterest", stream.name), stream.name).toBeDefined();
        const ctx = testContext({
          config,
          credentials: {
            clientId: "demo-pinterest-app-id",
            clientSecret: "demo-pinterest-app-secret",
            refreshToken: "demo-pinterest-refresh-token",
            accessToken: "demo-pinterest-access-token",
          },
          http: replayPinterest(recordings as PinterestRecording[]),
        });
        const window =
          stream.grain === "snapshot"
            ? { from: "2026-12-07", to: "2026-12-07" }
            : { from: "2026-09-08", to: "2026-12-07" };
        const { rows } = await stream.read(ctx, { window, mode: "incremental", state: null });
        expect(rows.length, stream.name).toBeGreaterThan(0);
        for (const row of rows) {
          expect(() => mapping?.payload.parse(row), `${stream.name} ${row.date}`).not.toThrow();
        }
      }
    });
  }
});
