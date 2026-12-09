// Replays fixtures by method, URL and request body. The SDK's recordedHttp matches only method and
// URL, but every GAQL query posts to the same searchStream URL, so the body has to pick the answer.

export interface BodyRecording {
  method?: string;
  url: string;
  /** Strings the request body must contain; the first recording that matches answers. */
  bodyIncludes?: string[];
  status?: number;
  body: unknown;
}

export interface Replay {
  http: (req: Request) => Promise<Response>;
  /** Each request made, as method, URL and body, in order. */
  requests: { method: string; url: string; body: string; headers: Headers }[];
}

export function replay(recordings: readonly BodyRecording[]): Replay {
  const requests: Replay["requests"] = [];
  const http = async (req: Request): Promise<Response> => {
    const body = await req.text();
    requests.push({ method: req.method, url: req.url, body, headers: req.headers });
    const hit = recordings.find(
      (r) =>
        (r.method ?? "GET") === req.method &&
        r.url === req.url &&
        (r.bodyIncludes ?? []).every((s) => body.includes(s)),
    );
    if (!hit) throw new Error(`No recording for ${req.method} ${req.url} ${body}`);
    const text = typeof hit.body === "string" ? hit.body : JSON.stringify(hit.body);
    return new Response(text, { status: hit.status ?? 200 });
  };
  return { http, requests };
}
