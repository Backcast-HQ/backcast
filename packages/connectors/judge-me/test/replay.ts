// Replays the hand-built Judge.me fixtures as Judge.me's API would answer them: the private token
// in `X-Api-Token` and the shop in `shop_domain` on every call, `GET /shops/info`, and `GET
// /reviews` listing every review (published or not, product and store), newest first, paged by
// `page` and `per_page`.

export interface JudgeMeFixtures {
  credentials: { shopDomain: string; apiToken: string };
  shop: unknown;
  reviews: Record<string, unknown>[];
}

export interface Seen {
  path: string;
  params: Record<string, string>;
}

export const API = "https://api.judge.me";

export function replayJudgeMe(
  fixtures: JudgeMeFixtures,
  seen: Seen[] = [],
  /** Pages at most this many, whatever per_page asks for, to exercise paging. */
  maxPage = Infinity,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const params = Object.fromEntries(url.searchParams);
    seen.push({ path: url.pathname, params });
    if (url.origin !== API) return Response.json({ error: "Not found" }, { status: 404 });
    if (
      req.headers.get("x-api-token") !== fixtures.credentials.apiToken ||
      params.shop_domain !== fixtures.credentials.shopDomain
    ) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (url.pathname === "/api/v1/shops/info") return Response.json(fixtures.shop);
    if (url.pathname !== "/api/v1/reviews") {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    const perPage = Math.min(Number(params.per_page ?? 10), 100, maxPage);
    const page = Number(params.page ?? 1);
    const all = [...fixtures.reviews].sort(
      (a, b) => Date.parse(String(b.created_at)) - Date.parse(String(a.created_at)),
    );
    const reviews = all.slice((page - 1) * perPage, page * perPage);
    return Response.json({ current_page: page, per_page: perPage, reviews });
  };
}
