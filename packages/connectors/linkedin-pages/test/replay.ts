// Replays the hand-built LinkedIn recordings. A request is matched by its method, its path (URNs
// in it decoded) and its query parameters other than `timeIntervals`, `start` and `count`. A matched
// statistics answer is then cut to the days its `timeIntervals` asks for, and a matched list to
// the page its `start` and `count` ask for, as LinkedIn's server does, so one recording answers
// every window a sync or a backfill plans. A request nothing matches fails.

export interface LinkedInRecording {
  method?: string;
  path: string;
  query?: Record<string, string>;
  status?: number;
  body: unknown;
}

const IGNORED = new Set(["timeIntervals", "start", "count"]);

function sameQuery(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/** `(timeRange:(start:1,end:2),timeGranularityType:DAY)` -> [1, 2). */
function range(timeIntervals: string | null): [number, number] | null {
  if (timeIntervals === null) return null;
  const m = /timeRange:\(start:(\d+),end:(\d+)\)/.exec(timeIntervals);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function cut(body: unknown, url: URL): unknown {
  if (!body || typeof body !== "object") return body;
  const elements = (body as { elements?: unknown }).elements;
  if (!Array.isArray(elements)) return body;
  const asked = range(url.searchParams.get("timeIntervals"));
  if (asked) {
    const [from, to] = asked;
    return {
      ...body,
      elements: elements.filter((e) => {
        const start = (e as { timeRange?: { start?: number } }).timeRange?.start ?? -1;
        return start >= from && start < to;
      }),
    };
  }
  const start = Number(url.searchParams.get("start") ?? "0");
  const count = Number(url.searchParams.get("count") ?? String(elements.length));
  return {
    ...body,
    paging: { start, count, links: [] },
    elements: elements.slice(start, start + count),
  };
}

export function replayLinkedIn(
  recordings: readonly LinkedInRecording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);
    const query: Record<string, string> = {};
    for (const [k, v] of url.searchParams) if (!IGNORED.has(k)) query[k] = v;
    const hit = recordings.find(
      (r) =>
        (r.method ?? "GET") === req.method && r.path === path && sameQuery(r.query ?? {}, query),
    );
    if (!hit) throw new Error(`No recording for ${req.method} ${path} ${JSON.stringify(query)}`);
    return Response.json(cut(hit.body, url), { status: hit.status ?? 200 });
  };
}
