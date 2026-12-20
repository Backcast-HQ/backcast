import { describeConnectorContract, testContext } from "@backcast/connectors-sdk/testing";
import { beforeEach } from "vitest";
import { connector, resetHistoryCache } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";
import { replaySemrush, type SemrushRecording } from "./replay.ts";

beforeEach(() => resetHistoryCache());

describeConnectorContract(connector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { domain: "example.com", market: "us", competitors: ["rival.example"] },
      credentials: { apiKey: "0123456789abcdef0123456789abcdef" },
      http: replaySemrush(recordings as SemrushRecording[]),
      accountTimeZone: "UTC",
    }),
});
