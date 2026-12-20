// Replays the hand-built TikTok Accounts API recordings. A request is matched by its method, its
// path, and its `business_id` and `cursor` (when it sends them). A matched `/business/get/` answer
// is then cut as TikTok's server would: to the fields asked for, and its daily `metrics` to the
// days `start_date` to `end_date` (none without them), so one recording answers every window. A
// request nothing matches fails, as does a call without the account holder's `Access-Token`.

export interface TikTokRecording {
  method?: string;
  path: string;
  query?: Record<string, string>;
  status?: number;
  body: unknown;
}

const MATCHED = ["business_id", "cursor"];

function cut(body: unknown, url: URL): unknown {
  if (!url.pathname.endsWith("/business/get/")) return body;
  const envelope = body as { data?: Record<string, unknown> };
  if (!envelope.data) return body;
  const fields = new Set<string>(JSON.parse(url.searchParams.get("fields") ?? "[]") as string[]);
  const from = url.searchParams.get("start_date");
  const to = url.searchParams.get("end_date");
  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(envelope.data)) {
    if (key !== "metrics" && fields.has(key)) data[key] = value;
  }
  const metrics = (envelope.data.metrics ?? []) as Record<string, unknown>[];
  data.metrics =
    from && to
      ? metrics
          .filter((m) => String(m.date) >= from && String(m.date) <= to)
          .map((m) =>
            Object.fromEntries(Object.entries(m).filter(([k]) => k === "date" || fields.has(k))),
          )
      : [];
  return { ...envelope, data };
}

export function replayTikTok(
  recordings: readonly TikTokRecording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const query: Record<string, string> = {};
    for (const k of MATCHED) {
      const v = url.searchParams.get(k);
      if (v !== null) query[k] = v;
    }
    const hit = recordings.find(
      (r) =>
        (r.method ?? "GET") === req.method &&
        r.path === url.pathname &&
        JSON.stringify(Object.entries(r.query ?? {}).sort()) ===
          JSON.stringify(Object.entries(query).sort()),
    );
    if (!hit)
      throw new Error(`No recording for ${req.method} ${url.pathname} ${JSON.stringify(query)}`);
    if (req.method === "GET" && !req.headers.get("Access-Token")) {
      throw new Error(`No Access-Token on ${url.pathname}`);
    }
    return Response.json(cut(hit.body, url), { status: hit.status ?? 200 });
  };
}
