// Replays fixtures by method, URL and request body. The SDK's recordedHttp matches only method and
// URL, but every report is asked for at the same URL, so the body has to pick the answer; and a
// report download is gzip, which a recording keeps as text and this gzips when it answers.
import { gzipSync } from "node:zlib";

export interface BodyRecording {
  method?: string;
  url: string;
  /** Strings the request body must contain; the first recording that matches answers. */
  bodyIncludes?: string[];
  status?: number;
  headers?: Record<string, string>;
  /** Kept as text where it holds ids past 2^53, which a parsed fixture would round. */
  body: unknown;
  /** Answer with the body gzipped, as Amazon's S3 report links do. */
  gzip?: boolean;
}

export interface Replay {
  http: (req: Request) => Promise<Response>;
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
    const init = { status: hit.status ?? 200, headers: hit.headers ?? {} };
    return new Response(hit.gzip ? new Uint8Array(gzipSync(text)) : text, init);
  };
  return { http, requests };
}
