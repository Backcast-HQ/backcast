// Replays recordings as the SDK's recordedHttp does, and also by request body: every Pinterest
// report is a POST to the same URL, told apart only by the JSON it sends. A recording with a
// `requestBody` answers only a request whose body is that JSON.
import { isDeepStrictEqual } from "node:util";
import type { Recording } from "@backcast/connectors-sdk/testing";

export type BodyRecording = Recording & { requestBody?: unknown };

export function replayHttp(
  recordings: readonly BodyRecording[],
): (req: Request) => Promise<Response> {
  return async (req) => {
    const text = req.method === "GET" ? "" : await req.text();
    const sent: unknown = text ? JSON.parse(text) : undefined;
    const hit = recordings.find(
      (r) =>
        (r.method ?? "GET") === req.method &&
        r.url === req.url &&
        (r.requestBody === undefined || isDeepStrictEqual(r.requestBody, sent)),
    );
    if (!hit) throw new Error(`No recording for ${req.method} ${req.url} ${text}`);
    const body = typeof hit.body === "string" ? hit.body : JSON.stringify(hit.body);
    return new Response(body, { status: hit.status ?? 200, headers: hit.headers ?? {} });
  };
}
