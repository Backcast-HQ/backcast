// Replays the doc-shaped Yotpo fixtures as Yotpo's API is documented to answer them: `POST
// /core/v3/stores/{store_id}/access_tokens` trades the API secret for a token, and `GET
// /v1/apps/{store_id}/reviews` with that token in `X-Yotpo-Token` lists published reviews (all of
// them with `deleted=true`), product and site, filtered by `source` and `since_date` (creation
// day), newest first, paged by `page` and `count`.

export interface YotpoFixtures {
  credentials: { storeId: string; secret: string };
  accessToken: string;
  reviews: Record<string, unknown>[];
}

export interface Seen {
  method: string;
  path: string;
  params: Record<string, string>;
}

export const API = "https://api.yotpo.com";

export function replayYotpo(
  fixtures: YotpoFixtures,
  seen: Seen[] = [],
): (req: Request) => Promise<Response> {
  const store = fixtures.credentials.storeId;
  return async (req) => {
    const url = new URL(req.url);
    const params = Object.fromEntries(url.searchParams);
    seen.push({ method: req.method, path: url.pathname, params });
    if (url.origin !== API) return Response.json({ message: "Not found" }, { status: 404 });
    if (req.method === "POST" && url.pathname === `/core/v3/stores/${store}/access_tokens`) {
      const body = (await req.json()) as { secret?: string };
      if (body.secret !== fixtures.credentials.secret) {
        return Response.json({ message: "Invalid secret" }, { status: 401 });
      }
      return Response.json({ access_token: fixtures.accessToken });
    }
    if (req.method !== "GET" || url.pathname !== `/v1/apps/${store}/reviews`) {
      return Response.json({ message: "Not found" }, { status: 404 });
    }
    if (req.headers.get("x-yotpo-token") !== fixtures.accessToken) {
      return Response.json({ message: "Access denied" }, { status: 401 });
    }
    for (const key of ["since_date", "since_updated_at"]) {
      const v = params[key];
      if (v !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        return Response.json({ message: `Invalid ${key}` }, { status: 400 });
      }
    }
    const since =
      params.since_date === undefined ? null : Date.parse(`${params.since_date}T00:00:00Z`);
    const all = fixtures.reviews
      .filter((r) => params.deleted === "true" || r.deleted !== true)
      .filter((r) =>
        params.source === "native" || params.source === "syndicated"
          ? r.source === params.source
          : true,
      )
      .filter((r) => since === null || Date.parse(String(r.created_at)) >= since)
      .sort((a, b) => Date.parse(String(b.created_at)) - Date.parse(String(a.created_at)));
    const count = Math.min(Number(params.count ?? 10), 100);
    const page = Number(params.page ?? 1);
    return Response.json({ reviews: all.slice((page - 1) * count, page * count) });
  };
}
