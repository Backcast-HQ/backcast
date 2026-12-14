// Replays recorded exchanges. YouTube's reports are GETs whose query string is the whole request,
// so a recording names the URL without its query and the parameters it must have: every one named
// must equal the request's, and the first recording that matches answers. A recording naming fewer
// parameters stands for every request it matches (a backfill's empty windows). An unrecorded
// request fails the test.
export interface Exchange {
  request: { method?: string; url: string; params?: Record<string, string> };
  response: { status?: number; headers?: Record<string, string>; body: unknown };
}

export function replay(exchanges: readonly Exchange[]) {
  const requests: { method: string; url: string }[] = [];
  const http = async (req: Request): Promise<Response> => {
    requests.push({ method: req.method, url: req.url });
    const url = new URL(req.url);
    const hit = exchanges.find(
      ({ request }) =>
        (request.method ?? "GET") === req.method &&
        request.url === `${url.origin}${url.pathname}` &&
        Object.entries(request.params ?? {}).every(([k, v]) => url.searchParams.get(k) === v),
    );
    if (!hit) throw new Error(`No recording for ${req.method} ${req.url}`);
    const { status = 200, headers = {}, body: out } = hit.response;
    return new Response(typeof out === "string" ? out : JSON.stringify(out), { status, headers });
  };
  return { http, requests };
}
