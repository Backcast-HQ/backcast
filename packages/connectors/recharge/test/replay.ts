// Replays the hand-built Recharge fixtures as Recharge's server would answer them: the token's
// information and store for the token in the header, and lists filtered by the query's `status`,
// `updated_at_*` and `processed_at_*` bounds, sorted by `updated_at`, and paged by `limit` and an
// opaque `next_cursor`. A request with a cursor carries only the cursor and limit, as Recharge
// requires, so the cursor holds the filters. One fixture answers every window a sync plans.

export interface RechargeFixtures {
  tokens: Record<string, { token_information: unknown; store: unknown }>;
  subscriptions: Record<string, unknown>[];
  charges: Record<string, unknown>[];
}

export interface Seen {
  path: string;
  params: Record<string, string>;
  version: string | null;
}

const LISTS = { "/subscriptions": "subscriptions", "/charges": "charges" } as const;

/** Recharge's filter times are UTC without a zone; a fixture's carry an offset. */
const ms = (value: string) => Date.parse(/(Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`);

function matches(item: Record<string, unknown>, filters: Record<string, string>): boolean {
  for (const [key, value] of Object.entries(filters)) {
    if (key === "status" && String(item.status) !== value) return false;
    const bound = /^(updated_at|processed_at|created_at)_(min|max)$/.exec(key);
    if (!bound) continue;
    const field = item[bound[1] ?? ""];
    if (typeof field !== "string") return false;
    const at = ms(field);
    if (bound[2] === "min" ? at < ms(value) : at > ms(value)) return false;
  }
  return true;
}

export function replayRecharge(
  fixtures: RechargeFixtures,
  seen: Seen[] = [],
  /** Pages at most this many, whatever limit is asked for, to exercise cursors. */
  maxPage = Infinity,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const params = Object.fromEntries(url.searchParams);
    seen.push({ path: url.pathname, params, version: req.headers.get("X-Recharge-Version") });
    const token = fixtures.tokens[req.headers.get("X-Recharge-Access-Token") ?? ""];
    if (!token) return Response.json({ errors: "Invalid token" }, { status: 401 });
    if (url.pathname === "/token_information") return Response.json(token.token_information);
    if (url.pathname === "/store") return Response.json(token.store);
    const key = LISTS[url.pathname as keyof typeof LISTS];
    if (!key) return Response.json({ errors: "Not found" }, { status: 404 });
    let filters: Record<string, string>;
    let offset = 0;
    if (params.cursor !== undefined) {
      if (Object.keys(params).some((k) => k !== "cursor" && k !== "limit")) {
        return Response.json(
          { errors: "cursor can't be combined with other filters" },
          { status: 422 },
        );
      }
      const decoded = JSON.parse(Buffer.from(params.cursor, "base64url").toString("utf8")) as {
        filters: Record<string, string>;
        offset: number;
      };
      filters = decoded.filters;
      offset = decoded.offset;
    } else {
      const { limit: _limit, ...rest } = params;
      filters = rest;
    }
    const limit = Math.min(Number(params.limit ?? 50), maxPage);
    const all = fixtures[key]
      .filter((item) => matches(item, filters))
      .sort((a, b) => ms(String(a.updated_at)) - ms(String(b.updated_at)));
    const pageItems = all.slice(offset, offset + limit);
    const next =
      offset + limit < all.length
        ? Buffer.from(JSON.stringify({ filters, offset: offset + limit })).toString("base64url")
        : null;
    return Response.json({ next_cursor: next, previous_cursor: null, [key]: pageItems });
  };
}
