// Replays the Semrush recordings. A recording answers a GET to its path whose query holds every
// parameter it names (the key included). A text report's lines are paged by `display_offset` and
// `display_limit` as Semrush's server pages them, newest first, so one recording answers every
// window a sync or backfill plans; a Position Tracking report's keywords are paged the same way.

export interface SemrushRecording {
  path: string;
  /** Parameters the request must carry, with these values. */
  params: Record<string, string>;
  status?: number;
  /** Report text (a header line, then lines), or JSON. */
  text?: string;
  json?: unknown;
}

export function replaySemrush(
  recordings: readonly SemrushRecording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const hit = recordings.find(
      (r) =>
        `${url.origin}${url.pathname}` === r.path &&
        Object.entries(r.params).every(([k, v]) => url.searchParams.get(k) === v),
    );
    if (!hit) {
      const type = url.searchParams.get("type") ?? "";
      throw new Error(`No recording for GET ${url.pathname} ${type}`);
    }
    const status = hit.status ?? 200;
    const limitParam = url.searchParams.get("display_limit");
    const offset = Number(url.searchParams.get("display_offset") ?? 0);
    if (hit.text !== undefined) {
      const [head, ...lines] = hit.text.split("\n").filter((l) => l !== "");
      if (head === undefined || head.startsWith("ERROR") || limitParam === null) {
        return new Response(hit.text, { status });
      }
      const page = lines.slice(offset, Number(limitParam));
      return new Response([head, ...page].join("\n"), { status });
    }
    const body = hit.json as { data?: Record<string, unknown> } | undefined;
    if (body?.data && limitParam !== null && !Array.isArray(body.data)) {
      const entries = Object.values(body.data).slice(offset, offset + Number(limitParam));
      return Response.json(
        { ...body, data: Object.fromEntries(entries.map((e, i) => [String(i), e])) },
        { status },
      );
    }
    return Response.json(hit.json, { status });
  };
}
