// Criteo's settings snapshot (ADR 0053): each ad set's activation status and cost controller, with
// no campaign rows (campaigns have no status) and no budget (its currency isn't given). Ids and
// values are made up.
import { runSync } from "@backcast/connectors-sdk";
import { MemoryDestination, testContext } from "@backcast/connectors-sdk/testing";
import { describe, expect, it } from "vitest";
import { connector, type SettingsRow, toAdSetSettings } from "../src/index.ts";
import recordings from "./fixtures/recordings.json";

interface Recording {
  method: string;
  url: string;
  request?: unknown;
  body: unknown;
}

const requests: string[] = [];
async function replay(req: Request): Promise<Response> {
  const posted = req.method === "POST" ? JSON.stringify(JSON.parse(await req.text())) : undefined;
  requests.push(`${req.method} ${req.url} ${posted ?? ""}`);
  const hit = (recordings as Recording[]).find(
    (r) =>
      r.method === req.method &&
      r.url === req.url &&
      (posted === undefined ? r.request === undefined : JSON.stringify(r.request) === posted),
  );
  if (!hit) throw new Error(`No recording for ${req.method} ${req.url} ${posted ?? ""}`);
  return new Response(JSON.stringify(hit.body));
}

describe("criteo settings snapshot", () => {
  it("keeps an ad set's activation status and cost controller, and no budget", () => {
    expect(
      toAdSetSettings(
        {
          id: 300001,
          attributes: {
            campaignId: "200001",
            schedule: { activationStatus: "on" },
            bidding: { costController: "COS" },
            budget: { budgetRenewal: "daily", budgetAmount: { value: 40 } },
          },
        },
        "2026-12-07",
      ),
    ).toEqual({
      date: "2026-12-07",
      level: "ad_group",
      objectId: "300001",
      campaignId: "200001",
      status: "on",
      dailyBudget: null,
      currency: null,
      bidStrategy: "COS",
    });
    expect(toAdSetSettings({ id: "300003", attributes: {} }, "2026-12-07")).toBeNull();
  });

  it("searches the advertiser's ad sets", async () => {
    const ctx = testContext({
      config: { advertiserId: "100001", currency: "USD" },
      credentials: {
        clientId: "demo-client-id",
        clientSecret: "demo-client-secret",
        refreshToken: "demo-refresh-token",
        accessToken: "demo-access-token",
      },
      http: replay,
      accountTimeZone: "America/Denver",
    });
    const dest = new MemoryDestination();
    const result = await runSync(connector, "settings_snapshot", ctx, dest, {
      today: "2026-12-07",
      mode: "incremental",
      state: null,
      now: () => "2026-12-07T12:00:00.000Z",
      sleep: async () => {},
    });
    expect(result.error).toBeUndefined();
    const rows = dest.rows(ctx.connectionId, "settings_snapshot") as unknown as SettingsRow[];
    expect(rows.map((r) => [r.objectId, r.campaignId, r.status, r.bidStrategy])).toEqual([
      ["300001", "200001", "on", "COS"],
      ["300002", "200002", "off", "CPC"],
    ]);
    expect(requests).toContain(
      'POST https://api.criteo.com/2026-07/marketing-solutions/ad-sets/search {"filters":{"advertiserIds":["100001"]}}',
    );
  });
});
