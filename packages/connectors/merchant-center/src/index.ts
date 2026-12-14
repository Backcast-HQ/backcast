// Google Merchant Center through the Merchant API's reports:search, a MerchantQL query over
// product_performance_view (ADR 0022). The Content API for Shopping shut down on 2026-08-18, so
// only the Merchant API is used.
import {
  AccessDeniedError,
  addDays,
  dayIn,
  defineConnector,
  defineStream,
  type AccountContext,
  type AccountInfo,
  type ConnectorContext,
  type DateWindow,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  googleCredentials,
  googleIdentity,
  googleJson,
  refreshGoogleToken,
  UnregisteredProjectError,
  type GoogleCredentials,
} from "./google.ts";
import {
  merchantQuery,
  productRow,
  productRows,
  reportPage,
  totalsRow,
  totalsRows,
  type ProductRow,
  type ReportPage,
  type TotalsRow,
} from "./report.ts";

export { classifyGoogleError, REGISTRATION_URL, UnregisteredProjectError } from "./google.ts";
export {
  addDecimal,
  merchantQuery,
  numberToDecimal,
  productRows,
  reportPage,
  totalsRows,
} from "./report.ts";

const API = "https://merchantapi.googleapis.com";
export const ACCOUNTS_URL = `${API}/accounts/v1/accounts`;

/** Rows per page. The API coerces anything above 100,000 down; completion is the page token. */
export const PAGE_SIZE = 25_000;

/**
 * Days per request. The API documents no maximum range, but the product cut is products x days x
 * methods x countries in one result set, so a window is asked a month at a time.
 */
export const DAYS_PER_REQUEST = 31;

const config = z.object({
  /** The Merchant Center account id, bare digits, as discovery lists it. */
  accountId: z.string().regex(/^\d{1,20}$/),
});
type Config = z.infer<typeof config>;
type Ctx = ConnectorContext<Config, GoogleCredentials>;

const account = z.object({
  accountId: z.string().regex(/^\d+$/).optional(),
  name: z.string().optional(),
  accountName: z.string().optional(),
  testAccount: z.boolean().optional(),
  timeZone: z.object({ id: z.string().optional() }).optional(),
});
type Account = z.infer<typeof account>;
const accountPage = z.object({
  accounts: z.array(account).optional(),
  nextPageToken: z.string().optional(),
});

const idOf = (a: Account) => a.accountId ?? a.name?.replace(/^accounts\//, "") ?? "";

function accountInfo(a: Account, parentId?: string): AccountInfo {
  const id = idOf(a);
  return {
    id,
    name: a.accountName?.trim() || id,
    // The day the reports are in: Google documents report dates in the account's zone.
    timeZone: a.timeZone?.id ?? null,
    // No account currency: each conversion value names its own.
    currency: null,
    ...(parentId ? { parentId } : {}),
  };
}

/** Every page of an account listing. */
async function listAll(ctx: AccountContext<GoogleCredentials>, url: string): Promise<Account[]> {
  const out: Account[] = [];
  let pageToken: string | undefined;
  do {
    const u = new URL(url);
    u.searchParams.set("pageSize", "500");
    if (pageToken) u.searchParams.set("pageToken", pageToken);
    const page = accountPage.parse(
      await googleJson(ctx, new Request(u), "Merchant Center accounts"),
    );
    out.push(...(page.accounts ?? []));
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return out;
}

/** Every page of one report query. */
async function search(ctx: Ctx, query: string): Promise<ReportPage[]> {
  const url = `${API}/reports/v1/accounts/${ctx.config.accountId}/reports:search`;
  const pages: ReportPage[] = [];
  let pageToken: string | undefined;
  do {
    const page = reportPage.parse(
      await googleJson(
        ctx,
        new Request(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query, pageSize: PAGE_SIZE, ...(pageToken ? { pageToken } : {}) }),
        }),
        "Merchant Center report",
      ),
    );
    pages.push(page);
    pageToken = page.nextPageToken || undefined;
  } while (pageToken);
  return pages;
}

/** The window a month at a time. Each chunk is read whole before any row is returned. */
export function chunks(window: DateWindow, days = DAYS_PER_REQUEST): DateWindow[] {
  const out: DateWindow[] = [];
  for (let from = window.from; from <= window.to; from = addDays(from, days)) {
    const to = addDays(from, days - 1);
    out.push({ from, to: to < window.to ? to : window.to });
  }
  return out;
}

async function describe(ctx: Ctx): Promise<AccountInfo> {
  const a = account.parse(
    await googleJson(
      ctx,
      new Request(`${ACCOUNTS_URL}/${ctx.config.accountId}`),
      "Merchant Center account",
    ),
  );
  return accountInfo({ ...a, accountId: a.accountId ?? ctx.config.accountId });
}

const MEASURES = ["clicks", "impressions", "conversions", "conversionValue"] as const;

export const connector = defineConnector<Config, GoogleCredentials>({
  id: "merchant-center",
  name: "Google Merchant Center",
  sdkVersion: 1,
  api: {
    version: "v1",
    sunsetsOn: null,
    docsUrl: "https://developers.google.com/merchant/api/latest-updates",
  },
  configSchema: config,
  credentialsSchema: googleCredentials,
  rateLimit: { concurrency: 2, requestsPerMinute: 60 },
  refresh: refreshGoogleToken,
  identityKey: googleIdentity,

  async check(ctx) {
    try {
      await describe(ctx);
      // Reading the account isn't reading its reports, which need the Performance and insights
      // access right: ask for one day of one metric.
      const day = addDays(dayIn(new Date().toISOString(), ctx.accountTimeZone), -1);
      const url = `${API}/reports/v1/accounts/${ctx.config.accountId}/reports:search`;
      await googleJson(
        ctx,
        new Request(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: `SELECT date, clicks FROM product_performance_view WHERE date BETWEEN '${day}' AND '${day}'`,
            pageSize: 1,
          }),
        }),
        "Merchant Center report",
      );
    } catch (error) {
      if (error instanceof UnregisteredProjectError) return { ok: false, reason: error.message };
      throw error;
    }
    return { ok: true };
  },

  describeAccount: describe,

  async listAccounts(ctx) {
    const found = new Map<string, AccountInfo>();
    for (const a of await listAll(ctx, ACCOUNTS_URL)) {
      const id = idOf(a);
      if (!id) continue;
      let children: Account[];
      try {
        children = await listAll(ctx, `${ACCOUNTS_URL}/${id}:listSubaccounts`);
      } catch (error) {
        // A standalone account, one this user can read but not manage, or one Google refuses for
        // itself (an unregistered project): list it alone, so connecting it names the problem and
        // the login's other accounts still show. Anything else (a sign-in, a network or a request
        // failure) stops discovery rather than hide an advanced account's sub-accounts.
        if (!(error instanceof AccessDeniedError || error instanceof UnregisteredProjectError))
          throw error;
        children = [];
      }
      if (children.length === 0) {
        if (!found.has(id)) found.set(id, accountInfo(a));
        continue;
      }
      // An advanced account: its sub-accounts hold the products and the reports.
      for (const child of children) {
        const childId = idOf(child);
        if (childId) found.set(childId, accountInfo(child, id));
      }
    }
    return [...found.values()];
  },

  streams: [
    defineStream<Config, GoogleCredentials, TotalsRow>({
      name: "performance_daily",
      grain: "day",
      // Google documents report dates in the Merchant Center account's zone.
      timeZone: "account",
      // The default: conversions land on the click's date, weeks after it (ADR 0022).
      restatementWindowDays: 60,
      rowSchema: totalsRow,
      measures: MEASURES,
      key: ["marketingMethod", "customerCountry", "currencyKey"],
      async read(ctx, { window }) {
        const rows: TotalsRow[] = [];
        for (const chunk of chunks(window)) {
          rows.push(
            ...totalsRows(await search(ctx, merchantQuery("totals", chunk.from, chunk.to))),
          );
        }
        return { rows, cursor: null };
      },
    }),
    defineStream<Config, GoogleCredentials, ProductRow>({
      name: "product_daily",
      grain: "day",
      timeZone: "account",
      restatementWindowDays: 60,
      // The same clicks as performance_daily, by offer. Google doesn't say whether it withholds
      // low-volume products here, so it's a re-cut, never a source of totals (ADR 0022).
      cutOf: "performance_daily",
      rowSchema: productRow,
      measures: MEASURES,
      key: ["marketingMethod", "customerCountry", "offerId", "currencyKey"],
      async read(ctx, { window }) {
        const rows: ProductRow[] = [];
        for (const chunk of chunks(window)) {
          rows.push(
            ...productRows(await search(ctx, merchantQuery("products", chunk.from, chunk.to))),
          );
        }
        return { rows, cursor: null };
      },
    }),
  ],
});
