// Replays the doc-shaped Omnisend fixtures as Omnisend's server would answer them, by its public
// reference: the key in `Authorization: Omnisend-API-Key …` with `Omnisend-Version: 2026-03-15`,
// the brand at /api/brands/current, campaigns and automations paged newest first by `limit` and
// an opaque `after` cursor, and reports at /api/analytics/reports. A report buckets each recorded
// send by the day its instant falls on at the offset the query's range is written in, keeps the
// range's `from` inclusive and `to` exclusive, and checks the request against the documented
// limits. One fixture answers every window a sync plans.

export interface OmnisendSend {
  /** When the message went out, as an ISO instant: Omnisend groups results by send date. */
  at: string;
  activityId: string;
  type: "Campaign" | "Automation";
  channel: "Email" | "SMS" | "Push";
  sent: number;
  failed: number;
  opened: number;
  clicked: number;
  unsubscribedUnique: number;
  attributedOrders: number;
  attributedRevenue: number;
}

export interface OmnisendFixtures {
  key: string;
  brand: Record<string, unknown>;
  campaigns: Record<string, unknown>[];
  automations: Record<string, unknown>[];
  sends: OmnisendSend[];
}

export interface Seen {
  method: string;
  path: string;
  params: Record<string, string>;
  body?: unknown;
}

const ORIGIN = "https://api.omnisend.com";
const OFFSET = /([+-])(\d{2}):(\d{2})$|Z$/;
const DAY_MS = 86_400_000;
const METRICS = new Set([
  "sent",
  "failed",
  "opened",
  "clicked",
  "unsubscribedUnique",
  "attributedOrders",
  "attributedRevenue",
]);

/** An RFC 3339 instant's offset, in minutes east of UTC. */
function offsetOf(value: string): number | null {
  const m = OFFSET.exec(value);
  if (!m) return null;
  if (m[0] === "Z") return 0;
  const minutes = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === "-" ? -minutes : minutes;
}

const problem = (status: number, detail: string) =>
  Response.json({ type: "about:blank", title: "Error", status, detail }, { status });

interface Query {
  alias: string;
  metrics: { name: string }[];
  dimensions: { name: string; granularity?: string }[];
  dateRange: { interval: string; from: string; to: string };
  filters?: { name: string; operator: string; values: string[] }[];
}

function report(fixtures: OmnisendFixtures, q: Query): Response | Record<string, unknown> {
  if (q.dateRange.interval !== "custom") return problem(400, "only custom ranges are replayed");
  const fromOffset = offsetOf(q.dateRange.from);
  const toOffset = offsetOf(q.dateRange.to);
  if (fromOffset === null || fromOffset !== toOffset) {
    return problem(400, "from and to must share one offset");
  }
  const from = Date.parse(q.dateRange.from);
  const to = Date.parse(q.dateRange.to);
  if (!(to > from)) return problem(400, "to must be after from");
  if (to - from > 60 * DAY_MS) return problem(400, "day granularity allows at most 60 days");
  const time = q.dimensions.find((d) => d.name === "timestamp");
  if (time?.granularity !== "day") return problem(400, "only day granularity is replayed");
  const others = q.dimensions.filter((d) => d.name !== "timestamp").map((d) => d.name);
  if (others.length > 2) return problem(400, "at most 2 dimensions besides timestamp");
  for (const m of q.metrics) {
    if (!METRICS.has(m.name)) return problem(400, `metric ${m.name} isn't replayed`);
  }
  const types = q.filters?.find((f) => f.name === "marketingActivityType")?.values ?? null;
  const rows = new Map<string, Record<string, unknown>>();
  for (const s of fixtures.sends) {
    const at = Date.parse(s.at);
    if (at < from || at >= to) continue;
    if (types && !types.includes(s.type)) continue;
    const day = new Date(at + fromOffset * 60_000).toISOString().slice(0, 10);
    const dims: Record<string, string> = { timestamp: day };
    if (others.includes("marketingActivityID")) dims.marketingActivityID = s.activityId;
    if (others.includes("marketingActivityType")) dims.marketingActivityType = s.type;
    if (others.includes("messageChannel")) dims.messageChannel = s.channel;
    const key = JSON.stringify(dims);
    let row = rows.get(key);
    if (!row) {
      row = { ...dims };
      for (const m of q.metrics) row[m.name] = 0;
      rows.set(key, row);
    }
    for (const m of q.metrics) {
      const add = s[m.name as keyof OmnisendSend] as number;
      // Revenue is summed in cents so the replay itself doesn't add float error.
      row[m.name] =
        m.name === "attributedRevenue"
          ? Math.round(((row[m.name] as number) + add) * 100) / 100
          : (row[m.name] as number) + add;
    }
  }
  return {
    alias: q.alias,
    dimensions: q.dimensions,
    metrics: q.metrics,
    rows: [...rows.values()],
  };
}

function cursorPage(all: Record<string, unknown>[], params: Record<string, string>, key: string) {
  const limit = Math.min(Number(params.limit ?? 100), 250);
  const start = params.after ? Number(Buffer.from(params.after, "base64url").toString()) : 0;
  const items = all.slice(start, start + limit);
  const hasMore = start + limit < all.length;
  return {
    [key]: items,
    paging: {
      cursors: {
        after: hasMore ? Buffer.from(String(start + limit)).toString("base64url") : null,
        before: null,
      },
      hasMore,
      limit,
    },
  };
}

export function replayOmnisend(
  fixtures: OmnisendFixtures,
  seen: Seen[] = [],
  /** Pages at most this many, whatever `limit` asks, to exercise paging. */
  maxPage = Infinity,
  /** Answers these paths with this status instead, to exercise errors. */
  failures: Record<
    string,
    { status: number; body?: unknown; headers?: Record<string, string> }
  > = {},
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    if (url.origin !== ORIGIN) throw new Error("Request to a host other than Omnisend's API");
    const params = Object.fromEntries(url.searchParams);
    const text = req.method === "POST" ? await req.text() : "";
    const body: unknown = text ? JSON.parse(text) : undefined;
    seen.push({ method: req.method, path: url.pathname, params, ...(body ? { body } : {}) });
    const failure = failures[url.pathname];
    if (failure) {
      return Response.json(failure.body ?? { title: "Refused", status: failure.status }, {
        status: failure.status,
        headers: failure.headers ?? {},
      });
    }
    if (req.headers.get("Authorization") !== `Omnisend-API-Key ${fixtures.key}`) {
      return problem(401, "invalid API key");
    }
    if (req.headers.get("Omnisend-Version") !== "2026-03-15") {
      return problem(400, "Omnisend-Version header is required");
    }
    const limited = { ...params, limit: String(Math.min(Number(params.limit ?? 100), maxPage)) };
    if (req.method === "GET" && url.pathname === "/api/brands/current") {
      return Response.json(fixtures.brand);
    }
    if (req.method === "GET" && url.pathname === "/api/campaigns") {
      return Response.json(cursorPage(fixtures.campaigns, limited, "campaigns"));
    }
    if (req.method === "GET" && url.pathname === "/api/automations") {
      return Response.json(cursorPage(fixtures.automations, limited, "automations"));
    }
    if (req.method === "POST" && url.pathname === "/api/analytics/reports") {
      if (req.headers.get("Content-Type") !== "application/json") {
        return problem(415, "Content-Type must be application/json");
      }
      const queries = (body as { queries?: Query[] } | undefined)?.queries ?? [];
      if (queries.length < 1 || queries.length > 4) return problem(400, "1 to 4 queries");
      const reports: Record<string, unknown>[] = [];
      for (const q of queries) {
        const r = report(fixtures, q);
        if (r instanceof Response) return r;
        reports.push(r);
      }
      return Response.json({ reports });
    }
    return problem(404, "not found");
  };
}
