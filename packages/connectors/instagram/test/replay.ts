// Replays the hand-built Graph API recordings. A request is matched by its path (after the version)
// and its parameters other than `since`, `until`, `after` and `appsecret_proof`; a recording that
// names `since` too matches only that one. A matched insights series is then cut to the days
// asked for, and a listing of posts to the times asked for, as Meta's server does, so one
// recording answers every window a sync or a backfill plans. A batched read (`?ids=a,b`) matches
// a recording by its other parameters, whose body holds every post by id: the ids asked for are
// answered, as Meta's server does. A request nothing matches fails.

export interface GraphRecording {
  path: string;
  params?: Record<string, string>;
  status?: number;
  body: unknown;
}

const IGNORED = new Set(["since", "until", "after", "appsecret_proof", "ids"]);

/** A `since` or `until`: a date, or a unix second, as an instant in ms. */
function instant(value: string | null): number | null {
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Date.parse(`${value}T00:00:00Z`);
}

const parse = (t: string) => Date.parse(t.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));

function sameParams(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/**
 * Cuts a body to (since, until]. A value's `end_time` closes its period, so it's kept when it falls
 * after `since` and no later than `until`, compared by the date for date bounds (Page insights)
 * and by the instant for unix bounds (Instagram). A post or media item is kept when it was made at
 * or after `since` and before `until`.
 */
function cut(body: unknown, since: string | null, until: string | null): unknown {
  const from = instant(since);
  const to = instant(until);
  if (from === null || to === null || !body || typeof body !== "object") return body;
  const dated = since !== null && !/^\d+$/.test(since);
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return body;
  const inRange = (end: string) => {
    if (!dated) {
      const t = parse(end);
      return t > from && t <= to;
    }
    // The Pacific day a value closes: its end_time less a second, then that date's midnight UTC.
    const day = Date.parse(
      new Date(parse(end) - 1000)
        .toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" })
        .concat("T00:00:00Z"),
    );
    return day >= from && day < to;
  };
  return {
    ...body,
    data: data
      .map((item: unknown) => {
        const x = item as {
          values?: { end_time: string }[];
          created_time?: string;
          timestamp?: string;
        };
        if (Array.isArray(x.values))
          return { ...x, values: x.values.filter((v) => inRange(v.end_time)) };
        return x;
      })
      .filter((item: unknown) => {
        const made =
          (item as { created_time?: string; timestamp?: string }).created_time ??
          (item as { timestamp?: string }).timestamp;
        if (made === undefined) return true;
        const t = parse(made);
        return t >= from && t < to;
      }),
  };
}

export function replayGraph(
  recordings: readonly GraphRecording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    const params: Record<string, string> = {};
    for (const [k, v] of url.searchParams) if (!IGNORED.has(k)) params[k] = v;
    const since = url.searchParams.get("since");
    const until = url.searchParams.get("until");
    const candidates = recordings.filter((r) => r.path === path);
    const exact = candidates.find((r) => {
      const own = r.params ?? {};
      if (own.since === undefined) return false;
      const { since: s, until: u, ...rest } = own;
      return s === since && (u === undefined || u === until) && sameParams(rest, params);
    });
    const hit =
      exact ??
      candidates.find(
        (r) => (r.params ?? {}).since === undefined && sameParams(r.params ?? {}, params),
      );
    if (!hit) throw new Error(`No recording for ${path} ${JSON.stringify(params)}`);
    const ids = url.searchParams.get("ids");
    if (ids !== null && (hit.status ?? 200) === 200) {
      const byId = hit.body as Record<string, unknown>;
      const answered = Object.fromEntries(
        ids.split(",").flatMap((id) => (id in byId ? [[id, byId[id]]] : [])),
      );
      return Response.json(answered);
    }
    const body = exact ? hit.body : cut(hit.body, since, until);
    return Response.json(body, { status: hit.status ?? 200 });
  };
}
