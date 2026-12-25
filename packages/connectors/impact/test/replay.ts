// Replays the Impact.com fixtures, built from the Brand API reference, as Impact's server would
// answer them: HTTP Basic with the account SID and auth token, programs listed under
// `/Advertisers/{SID}/Campaigns`, and actions under `/Advertisers/{SID}/Actions` for one
// `CampaignId`, filtered by `ActionDateStart` and `ActionDateEnd` on each action's `EventDate`
// instant (a range over 45 days refused), newest first, paged by `Page` and `PageSize` with the
// `@`-prefixed pagination attributes as strings and a relative `@nextpageuri`.

export interface ImpactFixtures {
  accountSid: string;
  authToken: string;
  programs: Record<string, unknown>[];
  actions: Record<string, Record<string, unknown>[]>;
}

export interface Seen {
  path: string;
  params: Record<string, string>;
}

const API = "https://api.impact.com";
const DAY = 86_400_000;

function paged(
  url: URL,
  all: unknown[],
  key: string,
  params: Record<string, string>,
  defaultSize: number,
  maxPage: number,
) {
  const size = Math.min(Number(params.PageSize ?? defaultSize), maxPage);
  const page = Number(params.Page ?? 1);
  const pages = Math.max(1, Math.ceil(all.length / size));
  const pageUri = (n: number) => {
    const u = new URL(url);
    u.searchParams.set("Page", String(n));
    return `${u.pathname}?${u.searchParams.toString()}`;
  };
  return {
    "@page": String(page),
    "@numpages": String(pages),
    "@pagesize": String(size),
    "@total": String(all.length),
    "@start": String((page - 1) * size),
    "@end": String(Math.min(page * size, all.length) - 1),
    "@uri": pageUri(page),
    "@firstpageuri": pageUri(1),
    "@previouspageuri": page > 1 ? pageUri(page - 1) : "",
    "@nextpageuri": page < pages ? pageUri(page + 1) : "",
    "@lastpageuri": pageUri(pages),
    [key]: all.slice((page - 1) * size, page * size),
  };
}

export function replayImpact(
  fixtures: ImpactFixtures,
  seen: Seen[] = [],
  /** Pages at most this many, whatever `PageSize` asks, to exercise paging. */
  maxPage = Infinity,
  /** Answers these paths with this status instead, to exercise errors. */
  failures: Record<
    string,
    { status: number; body?: unknown; headers?: Record<string, string> }
  > = {},
): (req: Request) => Promise<Response> {
  const auth = `Basic ${Buffer.from(`${fixtures.accountSid}:${fixtures.authToken}`).toString("base64")}`;
  return async (req) => {
    const url = new URL(req.url);
    if (url.origin !== API) throw new Error("Request to a host other than Impact's API");
    const params = Object.fromEntries(url.searchParams);
    seen.push({ path: url.pathname, params });
    const failure = failures[url.pathname];
    if (failure) {
      return Response.json(failure.body ?? { Status: "ERROR", Message: "Refused" }, {
        status: failure.status,
        headers: failure.headers ?? {},
      });
    }
    if (req.headers.get("Authorization") !== auth) {
      return Response.json({ Status: "ERROR", Message: "Unauthorized" }, { status: 401 });
    }
    const base = `/Advertisers/${fixtures.accountSid}`;
    if (url.pathname === `${base}/Campaigns`) {
      return Response.json(paged(url, fixtures.programs, "Campaigns", params, 1000, maxPage));
    }
    if (url.pathname === `${base}/Actions`) {
      const campaign = params.CampaignId;
      if (!campaign) {
        return Response.json(
          { Status: "ERROR", Message: "CampaignId is required" },
          { status: 400 },
        );
      }
      const from = params.ActionDateStart ? Date.parse(params.ActionDateStart) : null;
      const to = params.ActionDateEnd ? Date.parse(params.ActionDateEnd) : null;
      if (from !== null && to !== null && to - from > 45 * DAY) {
        return Response.json(
          { Status: "ERROR", Message: "The date range cannot exceed 45 days" },
          { status: 400 },
        );
      }
      const all = (fixtures.actions[campaign] ?? [])
        .filter((a) => {
          const at = Date.parse(String(a.EventDate));
          return (from === null || at >= from) && (to === null || at <= to + 999);
        })
        .sort((a, b) => Date.parse(String(b.CreationDate)) - Date.parse(String(a.CreationDate)));
      return Response.json(paged(url, all, "Actions", params, 20000, maxPage));
    }
    return Response.json({ Status: "ERROR", Message: "Not found" }, { status: 404 });
  };
}
