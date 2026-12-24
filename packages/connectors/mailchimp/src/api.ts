// Mailchimp's Marketing API (3.0): authorized requests to the key's data center, the account the
// key reaches, its connected stores, and campaign reports, with errors mapped to the SDK's. Never
// logs the key.
import {
  AccessDeniedError,
  PermanentError,
  RateLimitedError,
  ReauthRequiredError,
  TransientError,
  type ConnectorContext,
} from "@backcast/connectors-sdk";
import { z } from "zod";

/**
 * A Mailchimp API key: 32 hex characters, a dash, and the account's data center (`us21`). A key
 * carries full access to its account; Mailchimp has no read-only key, so Backcast only ever reads
 * with it.
 */
export const mailchimpCredentials = z.object({
  apiKey: z
    .string()
    .trim()
    .regex(/^[0-9a-f]{32}-[a-z]{2}[0-9]{1,3}$/, "isn't a Mailchimp API key, such as …-us21"),
});
export type MailchimpCredentials = z.infer<typeof mailchimpCredentials>;

type Ctx = Pick<ConnectorContext<unknown, MailchimpCredentials>, "credentials" | "http" | "signal">;

/** The data center a key names, which is the host its account's API is served from. */
export function dataCenter(apiKey: string): string {
  const dc = /-([a-z]{2}[0-9]{1,3})$/.exec(apiKey.trim())?.[1];
  if (dc === undefined) throw new ReauthRequiredError("the Mailchimp API key names no data center");
  return dc;
}

/** The API's root for a key: `https://<dc>.api.mailchimp.com/3.0`. */
export function apiBase(apiKey: string): string {
  return `https://${dataCenter(apiKey)}.api.mailchimp.com/3.0`;
}

const errorBody = z.object({
  title: z.string().optional(),
  detail: z.string().optional(),
});

/** Sends a GET with the key, and returns the parsed JSON or throws an SDK error. */
export async function mailchimpJson(ctx: Ctx, path: string, what: string): Promise<unknown> {
  const res = await ctx.http(
    new Request(`${apiBase(ctx.credentials.apiKey)}${path}`, {
      headers: {
        // Mailchimp takes a key as a bearer token, or as Basic auth's password.
        Authorization: `Bearer ${ctx.credentials.apiKey.trim()}`,
        Accept: "application/json",
      },
      signal: ctx.signal,
    }),
  );
  if (res.ok) return res.json();
  const text = await res.text().catch(() => "");
  throw classifyMailchimpError(res.status, text, what, res.headers.get("retry-after"));
}

/**
 * Maps a Mailchimp error to an SDK error. A 401 is a deleted or disabled key; a 403 is a key whose
 * user lost access, or a plan without the feature. A 429 is more than ten requests at once for the
 * user: wait and retry.
 */
export function classifyMailchimpError(
  status: number,
  body: string,
  what: string,
  retryAfter: string | null = null,
): Error {
  const parsed = errorBody.safeParse(safeJson(body)).data;
  const detail = parsed?.detail ?? parsed?.title ?? "";
  const summary = `${what} returned ${status}${detail ? `: ${detail.slice(0, 300)}` : ""}`;
  if (status === 401) return new ReauthRequiredError(summary);
  if (status === 403) return new AccessDeniedError(summary);
  if (status === 429) {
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

/**
 * The account a key reaches, from the API root. Only these fields are kept: the root also returns
 * the account owner's name and email, which Backcast never reads.
 */
export const accountDetails = z.object({
  account_id: z.string().min(1).max(100),
  account_name: z.string(),
  account_timezone: z.string().optional(),
});
export type AccountDetails = z.infer<typeof accountDetails>;

export async function getAccount(ctx: Ctx): Promise<AccountDetails> {
  const fields = "account_id,account_name,account_timezone";
  return accountDetails.parse(await mailchimpJson(ctx, `/?fields=${fields}`, "Mailchimp account"));
}

/**
 * Refuses to read an account other than the one connected: a key replaced with one from another
 * account must never mix two brands' emails.
 */
export async function connectedAccount(ctx: Ctx, accountId: string): Promise<AccountDetails> {
  const account = await getAccount(ctx);
  if (account.account_id !== accountId) {
    throw new PermanentError(
      `this Mailchimp key reaches account ${account.account_id}, not ${accountId}: add a login for the right account, or connect that one instead`,
    );
  }
  return account;
}

const currencyCode = z
  .string()
  .transform((c) => c.trim().toUpperCase())
  .pipe(z.union([z.string().regex(/^[A-Z]{3}$/), z.literal("")]));

const storesPage = z.object({
  stores: z.array(z.object({ id: z.string(), currency_code: currencyCode.optional() })),
  total_items: z.int().nonnegative(),
});

/** Mailchimp's largest page for any list. */
export const PAGE = 1000;

/**
 * The account's connected stores (Shopify and the like). Mailchimp attributes orders to campaigns
 * only through a connected store, so with none its ecommerce figures are unknown, not zero.
 */
export async function listStores(ctx: Ctx): Promise<{ id: string; currency: string }[]> {
  const out: { id: string; currency: string }[] = [];
  for (let offset = 0; ;) {
    const params = new URLSearchParams({
      fields: "stores.id,stores.currency_code,total_items",
      count: String(PAGE),
      offset: String(offset),
    });
    const page = storesPage.parse(
      await mailchimpJson(ctx, `/ecommerce/stores?${params}`, "Mailchimp stores"),
    );
    for (const s of page.stores) out.push({ id: s.id, currency: s.currency_code ?? "" });
    // A page can be shorter than asked for: the next starts where this one ended.
    offset += page.stores.length;
    if (page.stores.length === 0 || offset >= page.total_items) return out;
  }
}

const count = z.int().nonnegative();
const number = z.number().nonnegative();

export const campaignReport = z.object({
  id: z.string().min(1).max(100),
  campaign_title: z.string().nullable().optional(),
  /** regular, plaintext, absplit (or ab_split), rss, variate, automation or auto. */
  type: z.string(),
  send_time: z.string().nullable().optional(),
  emails_sent: count.default(0),
  bounces: z
    .object({
      hard_bounces: count.default(0),
      soft_bounces: count.default(0),
      syntax_errors: count.default(0),
    })
    .optional(),
  opens: z.object({ opens_total: count.default(0) }).optional(),
  clicks: z.object({ clicks_total: count.default(0) }).optional(),
  unsubscribed: count.default(0),
  ecommerce: z
    .object({
      total_orders: count.default(0),
      total_spent: number.default(0),
      currency_code: currencyCode.optional(),
    })
    .optional(),
});
export type CampaignReport = z.infer<typeof campaignReport>;

const reportsPage = z.object({
  reports: z.array(campaignReport),
  total_items: z.int().nonnegative(),
});

/** The fields of a report Backcast reads: nothing about recipients. */
export const REPORT_FIELDS = [
  "reports.id",
  "reports.campaign_title",
  "reports.type",
  "reports.send_time",
  "reports.emails_sent",
  "reports.bounces",
  "reports.opens.opens_total",
  "reports.clicks.clicks_total",
  "reports.unsubscribed",
  "reports.ecommerce",
  "total_items",
].join(",");

/**
 * Every campaign report sent in [since, before), complete or not at all. Mailchimp filters reports
 * by send time, and pages by offset up to 1,000 a page.
 */
export async function listReports(
  ctx: Ctx,
  since: string,
  before: string,
): Promise<CampaignReport[]> {
  const out: CampaignReport[] = [];
  for (let offset = 0; ;) {
    const params = new URLSearchParams({
      fields: REPORT_FIELDS,
      count: String(PAGE),
      offset: String(offset),
      since_send_time: since,
      before_send_time: before,
    });
    const page = reportsPage.parse(
      await mailchimpJson(ctx, `/reports?${params}`, "Mailchimp campaign reports"),
    );
    out.push(...page.reports);
    // A page can be shorter than asked for: the next starts where this one ended.
    offset += page.reports.length;
    if (offset >= page.total_items) break;
    if (page.reports.length === 0) {
      throw new TransientError(
        `Mailchimp gave ${out.length} of ${page.total_items} campaign reports; trying again rather than load part`,
      );
    }
  }
  return out;
}

/** One report, to prove the key can read reports: refused when connecting, not at the first sync. */
export async function probeReports(ctx: Ctx): Promise<void> {
  reportsPage.parse(
    await mailchimpJson(
      ctx,
      `/reports?${new URLSearchParams({ fields: "reports.id,reports.type,total_items", count: "1" })}`,
      "Mailchimp campaign reports",
    ),
  );
}
