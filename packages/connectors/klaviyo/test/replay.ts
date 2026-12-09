// Replays recorded exchanges. Klaviyo reports are POSTs whose bodies differ by window, so unlike the SDK's
// recordedHttp this matches the request body too: every field a recording names must equal the
// request's. A URL ending in * matches any URL it starts. An unrecorded request fails the test.
import { isDeepStrictEqual } from "node:util";

export interface Exchange {
  request: { method?: string; url: string; body?: Record<string, unknown> };
  response: { status?: number; headers?: Record<string, string>; body: unknown };
}

export function replay(exchanges: readonly Exchange[]) {
  const requests: { method: string; url: string; body: unknown }[] = [];
  const http = async (req: Request): Promise<Response> => {
    const text = req.method === "GET" ? "" : await req.text();
    const json = req.headers.get("content-type")?.includes("json") ?? false;
    const body: unknown = text && json ? JSON.parse(text) : text || undefined;
    requests.push({ method: req.method, url: req.url, body });
    const hit = exchanges.find(
      ({ request }) =>
        (request.method ?? "GET") === req.method &&
        (request.url.endsWith("*")
          ? req.url.startsWith(request.url.slice(0, -1))
          : request.url === req.url) &&
        Object.entries(request.body ?? {}).every(([k, v]) =>
          isDeepStrictEqual((body as Record<string, unknown> | undefined)?.[k], v),
        ),
    );
    if (!hit) throw new Error(`No recording for ${req.method} ${req.url} ${text}`);
    const { status = 200, headers = {}, body: out } = hit.response;
    return new Response(typeof out === "string" ? out : JSON.stringify(out), { status, headers });
  };
  return { http, requests };
}
