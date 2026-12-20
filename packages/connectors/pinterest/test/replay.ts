// Replays the hand-built Pinterest API v5 recordings. A request is matched by its method, its path
// and its query parameters other than `start_date`, `end_date`, `page_size` and `bookmark`. A
// matched account analytics answer is then cut to the days `start_date` to `end_date` ask for, as
// Pinterest's server would, so one recording answers every window. A request nothing matches
// fails, as does a call without a bearer token.

export interface PinterestRecording {
  method?: string;
  path: string;
  query?: Record<string, string>;
  status?: number;
  body: unknown;
}

const IGNORED = new Set(["start_date", "end_date", "page_size", "bookmark"]);

function sameQuery(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

function cut(body: unknown, url: URL): unknown {
  const from = url.searchParams.get("start_date");
  const to = url.searchParams.get("end_date");
  if (!from || !to || !body || typeof body !== "object") return body;
  return Object.fromEntries(
    Object.entries(body as Record<string, { daily_metrics?: { date: string }[] }>).map(
      ([key, block]) => [
        key,
        {
          ...block,
          daily_metrics: (block.daily_metrics ?? []).filter((d) => d.date >= from && d.date <= to),
        },
      ],
    ),
  );
}

export function replayPinterest(
  recordings: readonly PinterestRecording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const query: Record<string, string> = {};
    for (const [k, v] of url.searchParams) if (!IGNORED.has(k)) query[k] = v;
    const hit = recordings.find(
      (r) =>
        (r.method ?? "GET") === req.method &&
        r.path === url.pathname &&
        sameQuery(r.query ?? {}, query),
    );
    if (!hit)
      throw new Error(`No recording for ${req.method} ${url.pathname} ${JSON.stringify(query)}`);
    if (req.method === "GET" && !req.headers.get("Authorization")?.startsWith("Bearer ")) {
      throw new Error(`No bearer token on ${url.pathname}`);
    }
    return Response.json(cut(hit.body, url), { status: hit.status ?? 200 });
  };
}
