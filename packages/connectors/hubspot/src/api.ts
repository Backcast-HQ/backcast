// HubSpot's REST API: authorized requests, the portal's details, CRM search and lists, and errors
// mapped to the SDK's. Never logs the token.
import {
  AccessDeniedError,
  PermanentError,
  QuotaExhaustedError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type ConnectorContext,
} from "@backcast/connectors-sdk";
import { z } from "zod";

export const API = "https://api.hubapi.com";

/**
 * A service key or a private app's access token, made in the brand's own portal: both are bearer
 * tokens starting `pat-`, and each reaches exactly that portal.
 */
export const hubspotCredentials = z.object({
  accessToken: z
    .string()
    .regex(/^pat-[a-z0-9]+-[0-9a-z-]{20,}$/i, "isn't a HubSpot service key or private app token"),
});
export type HubSpotCredentials = z.infer<typeof hubspotCredentials>;

type Ctx = Pick<ConnectorContext<unknown, HubSpotCredentials>, "credentials" | "http" | "signal">;

const errorBody = z.object({
  message: z.string().optional(),
  category: z.string().optional(),
  /** On a 429: DAILY when the portal's daily allowance is spent, else a burst limit. */
  policyName: z.string().optional(),
});

/** Sends a request with the token, and returns the parsed JSON or throws an SDK error. */
export async function hubspotJson(
  ctx: Ctx,
  path: string,
  what: string,
  body?: unknown,
): Promise<unknown> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${ctx.credentials.accessToken}`,
    Accept: "application/json",
  };
  const init: RequestInit = { headers, signal: ctx.signal };
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    init.method = "POST";
    init.body = JSON.stringify(body);
  }
  const res = await ctx.http(new Request(`${API}${path}`, init));
  if (res.ok) return res.json();
  const text = await res.text().catch(() => "");
  throw classifyHubSpotError(res.status, text, what, res.headers.get("retry-after"));
}

/**
 * A GET whose 403 means the portal lacks the product or scope it reads (marketing emails without
 * Marketing Hub, or a token without the content scope): null then, nothing to read, not a fault.
 * Any other error throws as `hubspotJson`'s do.
 */
export async function hubspotJsonUnlessForbidden(
  ctx: Ctx,
  path: string,
  what: string,
): Promise<unknown> {
  const res = await ctx.http(
    new Request(`${API}${path}`, {
      headers: {
        Authorization: `Bearer ${ctx.credentials.accessToken}`,
        Accept: "application/json",
      },
      signal: ctx.signal,
    }),
  );
  if (res.ok) return res.json();
  const text = await res.text().catch(() => "");
  if (res.status === 403) return null;
  throw classifyHubSpotError(res.status, text, what, res.headers.get("retry-after"));
}

/**
 * Maps a HubSpot error to an SDK error. A 401 is a revoked or expired token; a 403 is a token
 * without a scope this read needs, which a new token fixes too.
 */
export function classifyHubSpotError(
  status: number,
  body: string,
  what: string,
  retryAfter: string | null = null,
): Error {
  const parsed = errorBody.safeParse(safeJson(body)).data;
  const detail = parsed?.message ?? "";
  const summary = `${what} returned ${status}${detail ? `: ${detail.slice(0, 300)}` : ""}`;
  if (status === 401) return new ReauthRequiredError(summary);
  if (status === 403) {
    return parsed?.category === "MISSING_SCOPES"
      ? new ReauthRequiredError(summary)
      : new AccessDeniedError(summary);
  }
  if (status === 429) {
    // The daily allowance refills at midnight in the portal's zone: no use retrying before.
    if (parsed?.policyName === "DAILY") return new QuotaExhaustedError(summary);
    const seconds = /^\d+$/.test(retryAfter?.trim() ?? "") ? Number(retryAfter) : undefined;
    return new RateLimitedError(summary, seconds ?? 10);
  }
  if (status === 408 || status >= 500) return new TransientError(summary);
  return new PermanentError(summary);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export const accountDetails = z.object({
  portalId: z.number().int().positive(),
  /** A zone name such as US/Eastern. */
  timeZone: z.string().optional(),
  companyCurrency: z.string().regex(/^[A-Z]{3}$/),
  uiDomain: z.string().optional(),
});
export type AccountDetails = z.infer<typeof accountDetails>;

/** The portal the token reaches: its id, zone and company currency. */
export async function getAccount(ctx: Ctx): Promise<AccountDetails> {
  return accountDetails.parse(
    await hubspotJson(ctx, "/account-info/2026-09/details", "HubSpot account details"),
  );
}

/**
 * Refuses to read a portal other than the one connected: a token replaced with one from another
 * portal must never mix two companies' CRMs (ADR 0022).
 */
export async function connectedAccount(ctx: Ctx, portalId: string): Promise<AccountDetails> {
  const account = await getAccount(ctx);
  if (String(account.portalId) !== portalId) {
    throw new PermanentError(
      `this HubSpot token reaches portal ${account.portalId}, not ${portalId}: add a login for the right portal, or connect that one instead`,
    );
  }
  return account;
}

const record = z.object({
  id: z.string(),
  properties: z.record(z.string(), z.string().nullable()),
  archivedAt: z.string().optional(),
});
export type CrmRecord = z.infer<typeof record>;

const searchPage = z.object({
  total: z.number().int().nonnegative(),
  results: z.array(record),
  paging: z.object({ next: z.object({ after: z.string() }).optional() }).optional(),
});

/** HubSpot's ceiling on one search query's results: past it, paging fails. */
export const SEARCH_CAP = 10_000;
const PAGE = 200;

/**
 * Every record of `object` whose `property` (epoch milliseconds) falls in [from, to], complete or
 * not at all. A range over the search cap is halved and read again, below a day if it must (a bulk
 * edit can touch more than the cap in a day); only a single millisecond over it throws.
 */
export async function searchAll(
  ctx: Ctx,
  object: "contacts" | "deals",
  property: string,
  properties: readonly string[],
  from: number,
  to: number,
): Promise<CrmRecord[]> {
  const page = async (after?: string) =>
    searchPage.parse(
      await hubspotJson(ctx, `/crm/v3/objects/${object}/search`, `HubSpot ${object} search`, {
        filterGroups: [
          {
            filters: [
              {
                propertyName: property,
                operator: "BETWEEN",
                value: String(from),
                highValue: String(to),
              },
            ],
          },
        ],
        properties,
        sorts: [{ propertyName: property, direction: "ASCENDING" }],
        limit: PAGE,
        ...(after === undefined ? {} : { after }),
      }),
    );
  const first = await page();
  if (first.total >= SEARCH_CAP) {
    if (to <= from) {
      throw new PermanentError(
        `HubSpot has ${first.total} ${object} at one instant; its search stops at ${SEARCH_CAP}, so they can't be read completely`,
      );
    }
    const mid = from + Math.floor((to - from) / 2);
    return [
      ...(await searchAll(ctx, object, property, properties, from, mid)),
      ...(await searchAll(ctx, object, property, properties, mid + 1, to)),
    ];
  }
  const out = [...first.results];
  for (let after = first.paging?.next?.after; after !== undefined;) {
    const next = await page(after);
    out.push(...next.results);
    after = next.paging?.next?.after;
  }
  if (out.length < first.total) {
    throw new TransientError(
      `HubSpot's ${object} search gave ${out.length} of ${first.total} records; trying again rather than load part`,
    );
  }
  return out;
}

/**
 * One record of `object`, to prove the token can search it: a token without a CRM scope is
 * refused when connecting, not at its first sync.
 */
export async function probeSearch(ctx: Ctx, object: "contacts" | "deals"): Promise<void> {
  searchPage.parse(
    await hubspotJson(ctx, `/crm/v3/objects/${object}/search`, `HubSpot ${object} search`, {
      limit: 1,
      properties: ["hs_object_id"],
    }),
  );
}

const listPage = z.object({
  results: z.array(record),
  paging: z.object({ next: z.object({ after: z.string() }).optional() }).optional(),
});

/**
 * The id of every live record of `object` (ADR 0041): the list endpoint, not search, which stops
 * at 10,000. No properties are asked for. Pages of 100, yielded as they come.
 */
export async function* listLiveIds(ctx: Ctx, object: "deals"): AsyncIterable<string> {
  let after: string | undefined;
  do {
    const params = new URLSearchParams({ limit: "100" });
    if (after !== undefined) params.set("after", after);
    const body = listPage.parse(
      await hubspotJson(ctx, `/crm/v3/objects/${object}?${params}`, `HubSpot ${object}`),
    );
    for (const rec of body.results) yield rec.id;
    after = body.paging?.next?.after;
  } while (after !== undefined);
}

/** Every archived (deleted or merged away) record of `object` HubSpot still lists. */
export async function listArchived(ctx: Ctx, object: "deals"): Promise<CrmRecord[]> {
  const out: CrmRecord[] = [];
  let after: string | undefined;
  do {
    const params = new URLSearchParams({ archived: "true", limit: "100" });
    if (after !== undefined) params.set("after", after);
    const body = listPage.parse(
      await hubspotJson(ctx, `/crm/v3/objects/${object}?${params}`, `HubSpot archived ${object}`),
    );
    out.push(...body.results);
    after = body.paging?.next?.after;
  } while (after !== undefined);
  return out;
}
