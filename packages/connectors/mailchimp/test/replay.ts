// Replays the hand-built Mailchimp fixtures as Mailchimp's Marketing API would answer them: the key
// as a bearer token, on its data center's host; the API root; connected stores and campaign
// reports paged by `count` (1,000 at most) and `offset` with `total_items`; reports filtered by
// `since_send_time` (inclusive) and `before_send_time` (exclusive). `fields` isn't applied: the
// connector's schemas drop what they don't read. One fixture answers every window a sync plans.

export interface MailchimpFixtures {
  account: Record<string, unknown>;
  stores: Record<string, unknown>[];
  reports: Record<string, unknown>[];
}

export interface Seen {
  path: string;
  params: Record<string, string>;
}

export const DC = "us21";
const API = `https://${DC}.api.mailchimp.com`;

function page(all: unknown[], params: Record<string, string>, key: string, maxPage: number) {
  const count = Math.min(Number(params.count ?? 10), 1000, maxPage);
  const offset = Number(params.offset ?? 0);
  return { [key]: all.slice(offset, offset + count), total_items: all.length };
}

export function replayMailchimp(
  fixtures: MailchimpFixtures,
  key: string,
  seen: Seen[] = [],
  /** Pages at most this many, whatever `count` asks, to exercise paging. */
  maxPage = Infinity,
  /** Answers these paths with this status instead, to exercise errors. */
  failures: Record<
    string,
    { status: number; body?: unknown; headers?: Record<string, string> }
  > = {},
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    if (url.origin !== API) throw new Error(`Request to ${url.origin}, not the key's data center`);
    const params = Object.fromEntries(url.searchParams);
    seen.push({ path: url.pathname, params });
    const failure = failures[url.pathname];
    if (failure) {
      return Response.json(
        failure.body ?? { title: "Refused", status: failure.status, detail: "Refused" },
        { status: failure.status, headers: failure.headers ?? {} },
      );
    }
    if (req.headers.get("Authorization") !== `Bearer ${key}`) {
      return Response.json(
        {
          type: "https://mailchimp.com/developer/marketing/docs/errors/",
          title: "API Key Invalid",
          status: 401,
          detail:
            "Your API key may be invalid, or you've attempted to access the wrong datacenter.",
          instance: "00000000-0000-0000-0000-000000000000",
        },
        { status: 401 },
      );
    }
    if (url.pathname === "/3.0/") return Response.json(fixtures.account);
    if (url.pathname === "/3.0/ecommerce/stores") {
      return Response.json(page(fixtures.stores, params, "stores", maxPage));
    }
    if (url.pathname === "/3.0/reports") {
      const since = params.since_send_time ? Date.parse(params.since_send_time) : -Infinity;
      const before = params.before_send_time ? Date.parse(params.before_send_time) : Infinity;
      const all = fixtures.reports.filter((r) => {
        const at = Date.parse(String(r.send_time));
        return at >= since && at < before;
      });
      return Response.json(page(all, params, "reports", maxPage));
    }
    return Response.json(
      {
        title: "Resource Not Found",
        status: 404,
        detail: "The requested resource could not be found.",
      },
      { status: 404 },
    );
  };
}
