// Replays the hand-built CallRail fixtures as CallRail's server would answer them: the key in the
// `Authorization: Token token="…"` header, accounts, companies and trackers paged by `page` and
// `per_page`, calls filtered by `company_id`, `start_date` and `end_date` and paged relatively
// (`relative_pagination=true`, an opaque `offset` in the `next_page` URL), and form submissions
// filtered and sorted by `submitted_at` the same way, paged by `page`. One fixture answers every
// window a sync plans.

export interface CallRailFixtures {
  key: string;
  accounts: Record<string, unknown>[];
  companies: Record<string, Record<string, unknown>[]>;
  trackers: Record<string, Record<string, unknown>[]>;
  calls: Record<string, Record<string, unknown>[]>;
  form_submissions: Record<string, Record<string, unknown>[]>;
}

export interface Seen {
  path: string;
  params: Record<string, string>;
}

const API = "https://api.callrail.com";

/** A date filter as CallRail reads it: a date is that day in UTC, a date-time its instant. */
function bound(value: string | undefined, end: boolean): number | null {
  if (value === undefined) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return Date.parse(`${value}T${end ? "23:59:59.999" : "00:00:00"}Z`);
  }
  return Date.parse(value) + (end ? 999 : 0);
}

function within(at: unknown, params: Record<string, string>): boolean {
  if (typeof at !== "string") return false;
  const ms = Date.parse(at);
  const from = bound(params.start_date, false);
  const to = bound(params.end_date, true);
  return (from === null || ms >= from) && (to === null || ms <= to);
}

function offsetPage(all: unknown[], params: Record<string, string>, key: string) {
  const perPage = Math.min(Number(params.per_page ?? 100), 250);
  const page = Number(params.page ?? 1);
  const items = all.slice((page - 1) * perPage, page * perPage);
  return {
    page,
    per_page: perPage,
    total_pages: Math.max(1, Math.ceil(all.length / perPage)),
    total_records: all.length,
    [key]: items,
  };
}

export function replayCallRail(
  fixtures: CallRailFixtures,
  seen: Seen[] = [],
  /** Pages at most this many, whatever `per_page` asks, to exercise paging. */
  maxPage = Infinity,
  /** Answers these paths with this status instead, to exercise errors. */
  failures: Record<
    string,
    { status: number; body?: unknown; headers?: Record<string, string> }
  > = {},
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    if (url.origin !== API) throw new Error("Request to a host other than CallRail's API");
    const params = Object.fromEntries(url.searchParams);
    seen.push({ path: url.pathname, params });
    const failure = failures[url.pathname];
    if (failure) {
      return Response.json(failure.body ?? { error: "Refused" }, {
        status: failure.status,
        headers: failure.headers ?? {},
      });
    }
    if (req.headers.get("Authorization") !== `Token token="${fixtures.key}"`) {
      return Response.json({ error: "HTTP Token: Access denied." }, { status: 401 });
    }
    const limited = {
      ...params,
      per_page: String(Math.min(Number(params.per_page ?? 100), maxPage)),
    };
    if (url.pathname === "/v3/a.json") {
      return Response.json(offsetPage(fixtures.accounts, limited, "accounts"));
    }
    const parts = url.pathname.split("/");
    // ["", "v3", "a", "<account>", "<list>.json"] or [..., "companies", "<company>.json"]
    const account = parts[3] ?? "";
    if (parts[1] !== "v3" || parts[2] !== "a" || !fixtures.companies[account]) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    const list = parts[4] ?? "";
    if (list === "companies" && parts.length === 6) {
      const id = (parts[5] ?? "").replace(/\.json$/, "");
      const company = fixtures.companies[account]?.find((c) => c.id === id);
      return company
        ? Response.json(company)
        : Response.json({ error: "Not found" }, { status: 404 });
    }
    const byCompany = (items: Record<string, unknown>[]) =>
      params.company_id === undefined
        ? items
        : items.filter(
            (i) =>
              i.company_id === params.company_id ||
              (i.company as { id?: string } | undefined)?.id === params.company_id,
          );
    if (list === "companies.json") {
      return Response.json(offsetPage(fixtures.companies[account] ?? [], limited, "companies"));
    }
    if (list === "trackers.json") {
      return Response.json(
        offsetPage(byCompany(fixtures.trackers[account] ?? []), limited, "trackers"),
      );
    }
    if (list === "calls.json") {
      const all = byCompany(fixtures.calls[account] ?? [])
        .filter((c) => within(c.start_time, params))
        .sort((a, b) => Date.parse(String(b.start_time)) - Date.parse(String(a.start_time)));
      if (params.relative_pagination !== "true") {
        return Response.json(offsetPage(all, limited, "calls"));
      }
      const perPage = Math.min(Number(limited.per_page), 250);
      const offset = Number(params.offset ?? 0);
      const items = all.slice(offset, offset + perPage);
      const hasNext = offset + perPage < all.length;
      const next = new URL(url);
      next.searchParams.set("offset", String(offset + perPage));
      return Response.json({
        per_page: perPage,
        has_next_page: hasNext,
        next_page: hasNext ? next.toString() : null,
        calls: items,
      });
    }
    if (list === "form_submissions.json") {
      const desc = params.order === "desc";
      const all = byCompany(fixtures.form_submissions[account] ?? [])
        .filter((f) => within(f.submitted_at, params))
        .sort(
          (a, b) =>
            (Date.parse(String(a.submitted_at)) - Date.parse(String(b.submitted_at))) *
            (desc ? -1 : 1),
        );
      return Response.json(offsetPage(all, limited, "form_submissions"));
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  };
}
