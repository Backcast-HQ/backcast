// Replays the MNTN recordings. Every /apidata query is a POST to the same URL, so a recording is
// matched by method, URL and, for a POST, the key and the set of columns asked for. A report's
// rows are then cut to the dates asked for and paged by `limit` and `offset`, as MNTN's server
// does, so one recording answers every window a sync or a backfill plans.

export interface MntnRecording {
  method: "GET" | "POST";
  url: string;
  /** For a POST: the key and columns it answers. */
  request?: { key: string; data: string[] };
  status?: number;
  body: unknown;
}

interface Query {
  key?: unknown;
  data?: unknown;
  begin?: unknown;
  end?: unknown;
  limit?: unknown;
  offset?: unknown;
}

const sameColumns = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length &&
  [...a]
    .map((c) => c.toLowerCase())
    .sort()
    .join() ===
    [...b]
      .map((c) => c.toLowerCase())
      .sort()
      .join();

function dayOf(row: Record<string, unknown>): string | null {
  const key = Object.keys(row).find((k) => k.toLowerCase() === "day");
  const value = key ? row[key] : undefined;
  return typeof value === "string" ? value.slice(0, 10) : null;
}

export function replayMntn(
  recordings: readonly MntnRecording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    if (req.method === "GET") {
      const hit = recordings.find((r) => r.method === "GET" && r.url === req.url);
      if (!hit) throw new Error(`No recording for GET ${new URL(req.url).pathname}`);
      return Response.json(hit.body, { status: hit.status ?? 200 });
    }
    const query = (await req.json()) as Query;
    const data = Array.isArray(query.data) ? (query.data as string[]) : [];
    const hit = recordings.find(
      (r) =>
        r.method === req.method &&
        r.url === req.url &&
        r.request !== undefined &&
        r.request.key === query.key &&
        sameColumns(r.request.data, data),
    );
    if (!hit) throw new Error(`No recording for POST ${new URL(req.url).pathname} ${data.join()}`);
    const body = hit.body as { rows?: Record<string, unknown>[] };
    if (!Array.isArray(body.rows)) return Response.json(hit.body, { status: hit.status ?? 200 });
    const begin = typeof query.begin === "string" ? query.begin : "0000-00-00";
    const end = typeof query.end === "string" ? query.end : "9999-99-99";
    const inRange = body.rows.filter((row) => {
      const day = dayOf(row);
      return day === null || (day >= begin && day <= end);
    });
    const offset = typeof query.offset === "number" ? query.offset : 0;
    const limit = typeof query.limit === "number" ? query.limit : inRange.length;
    return Response.json(
      {
        ...body,
        begin: `${begin}T00:00:00`,
        end: `${end}T23:59:59`,
        rows: inRange.slice(offset, offset + limit),
      },
      { status: hit.status ?? 200 },
    );
  };
}
