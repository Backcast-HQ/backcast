// Replays the hand-built Okendo fixtures as Okendo's Merchant API would answer them: Basic Auth
// with the store's User ID and key and the `okendo-api-version` header on every call, `GET
// /reviews` filtered by `status` (default `approved`), `isSyndicated` and `dateFrom` (on the
// creation time), newest first, paged by `limit` with a relative `nextUrl` until the last page.

export interface OkendoFixtures {
  credentials: { userId: string; apiKey: string };
  reviews: Record<string, unknown>[];
}

export interface Seen {
  path: string;
  params: Record<string, string>;
  version: string | null;
}

export const API = "https://api.okendo.io";

export function replayOkendo(
  fixtures: OkendoFixtures,
  seen: Seen[] = [],
  /** Pages at most this many, whatever limit is asked for, to exercise nextUrl. */
  maxPage = Infinity,
): (req: Request) => Promise<Response> {
  const expected = `Basic ${Buffer.from(
    `${fixtures.credentials.userId}:${fixtures.credentials.apiKey}`,
  ).toString("base64")}`;
  return async (req) => {
    const url = new URL(req.url);
    const params = Object.fromEntries(url.searchParams);
    seen.push({ path: url.pathname, params, version: req.headers.get("okendo-api-version") });
    if (url.origin !== API) return Response.json({ message: "Not found" }, { status: 404 });
    if (req.headers.get("authorization") !== expected) {
      return Response.json({ message: "Unauthorized" }, { status: 401 });
    }
    if (req.headers.get("okendo-api-version") !== "2025-02-01") {
      return Response.json({ message: "Invalid API version" }, { status: 400 });
    }
    if (url.pathname !== "/enterprise/reviews") {
      return Response.json({ message: "Not found" }, { status: 404 });
    }
    const status = params.status ?? "approved";
    const from = params.dateFrom === undefined ? null : Date.parse(params.dateFrom);
    const all = fixtures.reviews
      .filter((r) => r.status === status)
      .filter((r) =>
        params.isSyndicated === "false" ? r.syndicatedFromSubscriberId === undefined : true,
      )
      .filter((r) => from === null || Date.parse(String(r.dateCreated)) >= from)
      .sort((a, b) => Date.parse(String(b.dateCreated)) - Date.parse(String(a.dateCreated)));
    const limit = Math.min(Number(params.limit ?? 25), 100, maxPage);
    const offset = Number(params.offset ?? 0);
    const reviews = all.slice(offset, offset + limit);
    let nextUrl: string | undefined;
    if (offset + limit < all.length) {
      const next = new URLSearchParams(url.searchParams);
      next.set("offset", String(offset + limit));
      nextUrl = `/reviews?${next.toString()}`;
    }
    return Response.json(nextUrl === undefined ? { reviews } : { reviews, nextUrl });
  };
}
