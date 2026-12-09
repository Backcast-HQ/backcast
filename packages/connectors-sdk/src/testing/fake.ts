import { z } from "zod";
import { defineConnector, defineStream } from "../define.ts";
import { RateLimitedError, ReauthRequiredError, TransientError } from "../errors.ts";

/**
 * A connector for a fictional ad platform. It shows the shape a real connector takes and passes the
 * contract harness; it is not shipped as a data source.
 */
const config = z.object({ accountId: z.string().regex(/^\d+$/) });
const credentials = z.object({ apiToken: z.string().min(1) });
type Config = z.infer<typeof config>;
type Credentials = z.infer<typeof credentials>;

const row = z.object({
  date: z.iso.date(),
  campaignId: z.string(),
  impressions: z.int().nonnegative(),
  clicks: z.int().nonnegative(),
  spend: z.string().regex(/^\d+(\.\d{1,6})?$/), // exact decimal string, never a float
  currency: z.string().length(3),
});
export type FakeAdsRow = z.infer<typeof row>;

const BASE = "https://fake-ads.test/v1";

async function call(
  ctx: { http: (r: Request) => Promise<Response>; credentials: { apiToken: string } },
  url: string,
): Promise<unknown> {
  const res = await ctx.http(
    new Request(url, { headers: { Authorization: `Bearer ${ctx.credentials.apiToken}` } }),
  );
  if (res.status === 401 || res.status === 403)
    throw new ReauthRequiredError(`fake-ads returned ${res.status}`);
  if (res.status === 429) {
    const after = Number(res.headers.get("retry-after"));
    throw new RateLimitedError("fake-ads rate limited", Number.isFinite(after) ? after : undefined);
  }
  if (res.status >= 500) throw new TransientError(`fake-ads returned ${res.status}`);
  if (!res.ok) throw new Error(`fake-ads returned ${res.status}`);
  return res.json();
}

const insights = z.object({ data: z.array(row) });
const account = z.object({
  id: z.string(),
  name: z.string(),
  timezone: z.string(),
  currency: z.string(),
});

export const fakeAdsConnector = defineConnector<Config, Credentials>({
  id: "fake-ads",
  name: "Fake Ads",
  sdkVersion: 1,
  api: { version: "v1", sunsetsOn: null, docsUrl: "https://fake-ads.test/docs/versions" },
  configSchema: config,
  credentialsSchema: credentials,
  rateLimit: { concurrency: 2, requestsPerMinute: 120 },
  async check(ctx) {
    await call(ctx, `${BASE}/accounts/${ctx.config.accountId}`);
    return { ok: true };
  },
  async describeAccount(ctx) {
    const a = account.parse(await call(ctx, `${BASE}/accounts/${ctx.config.accountId}`));
    return { id: a.id, name: a.name, timeZone: a.timezone, currency: a.currency };
  },
  streams: [
    defineStream<Config, Credentials, FakeAdsRow>({
      name: "ad_performance_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 28,
      rowSchema: row,
      key: ["campaignId"],
      async read(ctx, { window }) {
        const url = `${BASE}/accounts/${ctx.config.accountId}/insights?since=${window.from}&until=${window.to}`;
        const body = insights.parse(await call(ctx, url));
        ctx.log("fake-ads insights read", { window, rows: body.data.length });
        return { rows: body.data, cursor: null };
      },
    }),
  ],
});

/**
 * A stand-in for the platform: deterministic rows for any date range, optional failures first.
 * Real connectors use recordedHttp() with stripped recordings instead.
 */
export function fakeAdsServer(opts: { fail?: number[]; empty?: boolean } = {}) {
  const queue = [...(opts.fail ?? [])];
  const requests: string[] = [];
  const handler = async (req: Request): Promise<Response> => {
    requests.push(req.url);
    const status = queue.shift();
    if (status) return new Response("{}", { status, headers: { "retry-after": "1" } });
    if (req.headers.get("authorization") !== "Bearer test-token-123")
      return new Response("{}", { status: 401 });
    const url = new URL(req.url);
    if (!url.pathname.endsWith("/insights")) {
      return Response.json({
        id: "1234",
        name: "Demo Ads",
        timezone: "America/Chicago",
        currency: "USD",
      });
    }
    const data: FakeAdsRow[] = [];
    if (!opts.empty) {
      const until = url.searchParams.get("until") ?? "";
      for (let d = url.searchParams.get("since") ?? until; d <= until;) {
        const n = Number(d.replaceAll("-", "")) % 97;
        for (const campaignId of ["c1", "c2"]) {
          data.push({
            date: d,
            campaignId,
            impressions: 1000 + n,
            clicks: 10 + (n % 7),
            spend: `${n}.25`,
            currency: "USD",
          });
        }
        const next = new Date(`${d}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        d = next.toISOString().slice(0, 10);
      }
    }
    return Response.json({ data });
  };
  return { handler, requests };
}
