// The Semrush connector (ADR 0022's Semrush section, with ADR 0036's table changes): a domain's
// monthly organic and paid figures and its backlink profile, for the brand's own domain and each
// competitor saved on the brand, and Position Tracking's daily rankings for the campaigns set up in
// the Semrush account. Bring your own key in every edition: Backcast doesn't resell rank data.
//
// Semrush bills API units per line, so every stream reads only what its window needs and checks
// the key's balance (a free call) before spending: domain figures 10 units a month per domain,
// backlinks 40 a point per domain, Position Tracking 100 a keyword per read (any range costs the
// same), which is why it reads weekly (Signal's cadence) over a 35-day window.

import {
  defineConnector,
  defineStream,
  PermanentError,
  QuotaExhaustedError,
  ReauthRequiredError,
  type AccountInfo,
  type ConnectorContext,
  type DateString,
} from "@backcast/connectors-sdk";
import { z } from "zod";
import {
  ANALYTICS_BASE,
  assertUnits,
  BACKLINKS_BASE,
  credentialsSchema,
  jsonCall,
  PRICE,
  PROJECTS_BASE,
  REPORTS_BASE,
  textReport,
  unitBalance,
  type CallContext,
  type Credentials,
} from "./client.ts";
import { DEFAULT_MARKET, isSemrushDatabase } from "./databases.ts";
import { isHost, normalizeDomain } from "./domains.ts";
import {
  backlinkMonths,
  compact,
  completeMonths,
  domainMonths,
  keywordDays,
  monthsSpanned,
  oldestDay,
  type BacklinksMonthRow,
  type DomainMonthRow,
  type KeywordDayRow,
} from "./rows.ts";

export { credentialsSchema, PRICE, unitBalance, type Credentials } from "./client.ts";
export { DEFAULT_MARKET, isSemrushDatabase, SEMRUSH_DATABASES } from "./databases.ts";
export { isHost, normalizeDomain } from "./domains.ts";

const host = z.string().refine(isHost, "isn't a domain such as example.com");

export const configSchema = z.object({
  /** The brand's own domain, a lowercase host without `www.`. */
  domain: host,
  /** The Semrush regional database its domain figures are read from. */
  market: z.string().refine(isSemrushDatabase, "isn't a Semrush database").default(DEFAULT_MARKET),
  /**
   * The competitor domains saved on the brand (ADR 0022, settled answer 6), copied here whenever
   * the brand's list changes, so a change reads their history.
   */
  competitors: z.array(host).max(10).default([]),
});
export type Config = z.infer<typeof configSchema>;

type Ctx = ConnectorContext<Config, Credentials>;

/** Each domain a monthly stream reads: the brand's own, then its competitors, each once. */
export function domainsOf(config: Config): { domain: string; role: "own" | "competitor" }[] {
  const out: { domain: string; role: "own" | "competitor" }[] = [
    { domain: config.domain, role: "own" },
  ];
  for (const d of config.competitors) {
    if (!out.some((o) => o.domain === d)) out.push({ domain: d, role: "competitor" });
  }
  return out;
}

const call = (ctx: Ctx): CallContext => ({
  credentials: ctx.credentials,
  http: ctx.http,
  signal: ctx.signal,
});

// History reads within one process, so a backfill's next window pages on from where the last one
// stopped instead of buying the newer lines again. Keyed by connection, report and domain, never
// by the key; kept six hours.
const HISTORY_TTL_MS = 6 * 3_600_000;
const history = new Map<string, { at: number; lines: Record<string, string>[]; done: boolean }>();

/** Forgets the history reads kept between windows: for tests. */
export function resetHistoryCache(): void {
  history.clear();
}

type Report = "domain" | "backlinks";

/**
 * A report's lines from the newest back to `from`, a page at a time (Semrush lists newest first
 * and bills per line), each page the size of the months the window spans. Returns what it spent.
 */
async function historyBack(
  ctx: Ctx,
  report: Report,
  key: string,
  from: DateString,
  pageSize: number,
  page: (offset: number, limit: number) => URL,
): Promise<{ lines: Record<string, string>[]; spent: number }> {
  const cacheKey = `${ctx.connectionId}|${report}|${key}`;
  const now = Date.now();
  let held = history.get(cacheKey);
  if (!held || now - held.at > HISTORY_TTL_MS) held = { at: now, lines: [], done: false };
  let spent = 0;
  const price = report === "domain" ? PRICE.domainHistoryLine : PRICE.backlinksLine;
  for (;;) {
    const oldest = oldestDay(held.lines, report);
    if (held.done || (oldest !== null && oldest < from)) break;
    const offset = held.lines.length;
    const lines = await textReport(
      call(ctx),
      page(offset, offset + pageSize),
      report === "domain" ? "the domain's monthly figures" : "the domain's backlinks",
    );
    spent += lines.length * price;
    held.lines.push(...lines);
    if (lines.length < pageSize) held.done = true;
  }
  history.set(cacheKey, held);
  return { lines: held.lines, spent };
}

/** The months from the window's first to the current one: a first page that reaches it. */
const pageSizeFor = (from: DateString): number =>
  monthsSpanned(from, new Date().toISOString().slice(0, 10)) + 1;

async function readDomainMonths(ctx: Ctx, window: { from: string; to: string }) {
  const months = completeMonths(window);
  if (months.size === 0) return { rows: [], cursor: null };
  const domains = domainsOf(ctx.config);
  const size = pageSizeFor(window.from);
  await assertUnits(
    call(ctx),
    domains.length * size * PRICE.domainHistoryLine,
    "the domains' monthly figures",
  );
  const rows: DomainMonthRow[] = [];
  let spent = 0;
  for (const { domain, role } of domains) {
    const read = await historyBack(
      ctx,
      "domain",
      `${domain}|${ctx.config.market}`,
      window.from,
      size,
      (offset, limit) => {
        const url = new URL(ANALYTICS_BASE);
        url.searchParams.set("type", "domain_rank_history");
        url.searchParams.set("domain", domain);
        url.searchParams.set("database", ctx.config.market);
        url.searchParams.set("export_columns", "Dt,Or,Ot,Oc,Ad,At,Ac");
        url.searchParams.set("display_sort", "dt_desc");
        url.searchParams.set("display_limit", String(limit));
        if (offset > 0) url.searchParams.set("display_offset", String(offset));
        return url;
      },
    );
    spent += read.spent;
    rows.push(...domainMonths(read.lines, { domain, market: ctx.config.market, role, months }));
  }
  ctx.log("semrush units spent", { stream: "domain_monthly", units: spent });
  return { rows, cursor: null };
}

async function readBacklinkMonths(ctx: Ctx, window: { from: string; to: string }) {
  const months = completeMonths(window);
  if (months.size === 0) return { rows: [], cursor: null };
  const domains = domainsOf(ctx.config);
  const size = pageSizeFor(window.from);
  await assertUnits(call(ctx), domains.length * size * PRICE.backlinksLine, "the backlinks");
  const rows: BacklinksMonthRow[] = [];
  let spent = 0;
  for (const { domain, role } of domains) {
    const read = await historyBack(ctx, "backlinks", domain, window.from, size, (offset, limit) => {
      const url = new URL(BACKLINKS_BASE);
      url.searchParams.set("type", "backlinks_historical");
      url.searchParams.set("target", domain);
      url.searchParams.set("target_type", "root_domain");
      url.searchParams.set("export_columns", "date,backlinks_num,domains_num,score");
      url.searchParams.set("display_limit", String(limit));
      if (offset > 0) url.searchParams.set("display_offset", String(offset));
      return url;
    });
    spent += read.spent;
    rows.push(...backlinkMonths(read.lines, { domain, role, months }));
  }
  ctx.log("semrush units spent", { stream: "backlinks_monthly", units: spent });
  return { rows, cursor: null };
}

const projectList = z.array(
  z
    .object({
      project_id: z.union([z.number(), z.string()]),
      project_name: z.string().nullish(),
      url: z.string(),
      tools: z.array(z.object({ tool: z.string() }).loose()).nullish(),
    })
    .loose(),
);
export type SemrushProject = { id: string; name: string; domain: string; tracking: boolean };

/** The account's projects (100 units): each with its domain, and whether Position Tracking is on. */
export async function listProjects(c: CallContext): Promise<SemrushProject[]> {
  const url = new URL(PROJECTS_BASE);
  url.searchParams.set("filter", "all");
  const parsed = projectList.safeParse(await jsonCall(c, url, "the projects"));
  if (!parsed.success) throw new PermanentError("Semrush sent a project list Backcast can't read");
  return parsed.data.flatMap((p) => {
    const domain = normalizeDomain(p.url);
    if (domain === null) return [];
    return [
      {
        id: String(p.project_id),
        name: (p.project_name ?? "").trim() || domain,
        domain,
        tracking: (p.tools ?? []).some((t) => t.tool === "tracking"),
      },
    ];
  });
}

const campaignList = z
  .object({
    campaigns: z
      .array(
        z
          .object({
            id: z.string().regex(/^[0-9]{1,30}_[0-9]{1,30}$/),
            keywords_count: z.union([z.number(), z.string()]).nullish(),
          })
          .loose(),
      )
      .nullish(),
  })
  .loose();
export type TrackingCampaign = { id: string; keywords: number };

/** A project's Position Tracking campaigns (100 units), each with its keyword count. */
export async function listCampaigns(
  c: CallContext,
  projectId: string,
): Promise<TrackingCampaign[]> {
  const url = new URL(`${PROJECTS_BASE}/${encodeURIComponent(projectId)}/tracking/campaigns`);
  const parsed = campaignList.safeParse(await jsonCall(c, url, "the tracking campaigns"));
  if (!parsed.success) throw new PermanentError("Semrush sent a campaign list Backcast can't read");
  return (parsed.data.campaigns ?? []).map((x) => ({
    id: x.id,
    keywords: Math.max(0, Math.min(10_000, Number(x.keywords_count ?? 0) || 0)),
  }));
}

/** Keywords per report page. Semrush bills per keyword returned, whatever the page size. */
const KEYWORD_PAGE = 500;

async function readKeywordDays(ctx: Ctx, window: { from: string; to: string }) {
  const c = call(ctx);
  await assertUnits(c, PRICE.projectsRequest, "the Position Tracking projects");
  const projects = (await listProjects(c)).filter(
    (p) => p.tracking && p.domain === ctx.config.domain,
  );
  await assertUnits(c, projects.length * PRICE.projectsRequest, "the Position Tracking campaigns");
  const campaigns: TrackingCampaign[] = [];
  for (const p of projects) campaigns.push(...(await listCampaigns(c, p.id)));
  let spent = PRICE.projectsRequest * (1 + projects.length);
  // Missing access is said, never shown as no rankings (ADR 0022: Position Tracking only reads
  // projects set up in the account). The domain and backlink streams carry on.
  if (campaigns.length === 0) {
    throw new PermanentError(
      "No Position Tracking campaign in this Semrush account tracks the connection's domain: set one up in Semrush's Position Tracking to report rankings. Domain and backlink figures keep syncing",
    );
  }
  const keywords = campaigns.reduce((n, x) => n + x.keywords, 0);
  await assertUnits(c, keywords * PRICE.trackedKeyword, "the tracked keywords' rankings");
  const rows: KeywordDayRow[] = [];
  for (const campaign of campaigns) {
    for (let offset = 0; offset < Math.max(campaign.keywords, 1); offset += KEYWORD_PAGE) {
      const url = new URL(`${REPORTS_BASE}${encodeURIComponent(campaign.id)}/tracking/`);
      url.searchParams.set("action", "report");
      url.searchParams.set("type", "tracking_position_organic");
      url.searchParams.set("date_begin", compact(window.from));
      url.searchParams.set("date_end", compact(window.to));
      url.searchParams.set("display_limit", String(KEYWORD_PAGE));
      if (offset > 0) url.searchParams.set("display_offset", String(offset));
      const page = keywordDays(await jsonCall(c, url, "the tracked keywords' rankings"), {
        trackingId: campaign.id,
        from: window.from,
        to: window.to,
      });
      spent += page.keywords * PRICE.trackedKeyword;
      rows.push(...page.rows);
      if (page.keywords < KEYWORD_PAGE) break;
    }
  }
  ctx.log("semrush units spent", { stream: "position_tracking", units: spent });
  return { rows, cursor: null };
}

/**
 * About how many units a week the connection spends, and once for history, for the setup page:
 * the monthly streams re-read the month before and this one each week; Position Tracking reads
 * every tracked keyword each week. Backlink points may come weekly, so theirs is a floor.
 */
export function unitEstimate(opts: { domains: number; keywords: number; projects: number }): {
  weekly: number;
  history: number;
} {
  const monthly = opts.domains * 2 * (PRICE.domainHistoryLine + PRICE.backlinksLine);
  const tracking =
    opts.keywords > 0
      ? PRICE.projectsRequest * (1 + opts.projects) + opts.keywords * PRICE.trackedKeyword
      : 0;
  return {
    weekly: monthly + tracking,
    history: opts.domains * 13 * (PRICE.domainHistoryLine + PRICE.backlinksLine),
  };
}

const WEEK_HOURS = 168;

export const connector = defineConnector<Config, Credentials>({
  id: "semrush",
  name: "Semrush",
  sdkVersion: 1,
  // The Standard and Projects APIs v3. Semrush lists v3 as deprecated in favor of v4, with no
  // retirement date, and v4 needs a key of its own: the move waits for a date.
  api: { version: "v3", sunsetsOn: null, docsUrl: "https://developer.semrush.com/api/" },
  configSchema,
  credentialsSchema,
  // Semrush allows 10 requests a second per account; one at a time keeps well under it.
  rateLimit: { concurrency: 1, requestsPerMinute: 300 },
  streams: [
    defineStream<Config, Credentials, DomainMonthRow>({
      name: "domain_monthly",
      grain: "month",
      timeZone: "utc",
      readsConfig: ["domain", "market", "competitors"],
      measures: [
        "organicKeywords",
        "organicTraffic",
        "organicTrafficCost",
        "paidKeywords",
        "paidTraffic",
        "paidTrafficCost",
      ],
      // The month before and this one, each week: a month is written once it's over, and
      // restated the week after (ADR 0036's two months).
      restatementWindowDays: 31,
      reportingLagDays: 1,
      backfillDays: 365,
      everyHours: WEEK_HOURS,
      rowSchema: z.object({
        date: z.iso.date(),
        domain: host,
        market: z.string(),
        role: z.enum(["own", "competitor"]),
        organicKeywords: z.number().nullable(),
        organicTraffic: z.number().nullable(),
        organicTrafficCost: z.string().nullable(),
        paidKeywords: z.number().nullable(),
        paidTraffic: z.number().nullable(),
        paidTrafficCost: z.string().nullable(),
      }),
      key: ["domain", "market"],
      read: (ctx, req) => readDomainMonths(ctx, req.window),
    }),
    defineStream<Config, Credentials, BacklinksMonthRow>({
      name: "backlinks_monthly",
      grain: "month",
      timeZone: "utc",
      readsConfig: ["domain", "competitors"],
      measures: ["backlinks", "referringDomains", "authorityScore"],
      restatementWindowDays: 31,
      reportingLagDays: 1,
      backfillDays: 365,
      everyHours: WEEK_HOURS,
      rowSchema: z.object({
        date: z.iso.date(),
        domain: host,
        role: z.enum(["own", "competitor"]),
        backlinks: z.number().nullable(),
        referringDomains: z.number().nullable(),
        authorityScore: z.number().nullable(),
      }),
      key: ["domain"],
      read: (ctx, req) => readBacklinkMonths(ctx, req.window),
    }),
    defineStream<Config, Credentials, KeywordDayRow>({
      name: "position_tracking",
      grain: "day",
      timeZone: "utc",
      readsConfig: ["domain"],
      measures: ["position", "visibility", "estimatedTraffic"],
      // Weekly over 35 days, so every day is still loaded (ADR 0022). Each read bills every
      // keyword whatever its range, so history is one more read of 30 days, not a year of them:
      // rankings start about two months before the connection.
      restatementWindowDays: 35,
      backfillDays: 64,
      everyHours: WEEK_HOURS,
      rowSchema: z.object({
        date: z.iso.date(),
        trackingId: z.string(),
        keyword: z.string(),
        tags: z.array(z.string()),
        searchVolume: z.number().nullable(),
        position: z.number().nullable(),
        visibility: z.string().nullable(),
        estimatedTraffic: z.string().nullable(),
        landingUrl: z.string().nullable(),
      }),
      key: ["trackingId", "keyword"],
      read: (ctx, req) => readKeywordDays(ctx, req.window),
    }),
  ],

  // The domains of the account's projects; any other domain is typed in. Listing costs 100 units.
  async listAccounts(ctx): Promise<AccountInfo[]> {
    const c = { credentials: ctx.credentials, http: ctx.http, signal: ctx.signal };
    const projects = await listProjects(c);
    const seen = new Map<string, AccountInfo>();
    for (const p of projects) {
      if (seen.has(p.domain)) continue;
      seen.set(p.domain, {
        id: p.domain,
        name: p.name === p.domain ? p.domain : `${p.domain} (${p.name})`,
        timeZone: "UTC",
        currency: "USD",
      });
    }
    return [...seen.values()];
  },

  // A domain needs no lookup: Semrush reads any domain, and reports in UTC days and USD.
  async describeAccount(ctx): Promise<AccountInfo> {
    return { id: ctx.config.domain, name: ctx.config.domain, timeZone: "UTC", currency: "USD" };
  },

  // The key works and has units to spend: a free call. What's missing is said, never a bare no.
  async check(ctx) {
    try {
      const balance = await unitBalance(call(ctx));
      if (balance <= 0) {
        return {
          ok: false,
          reason:
            "this key has no API units left. Semrush's API needs a Business plan with API units bought on top: buy units in Semrush, then connect again",
        };
      }
      return { ok: true };
    } catch (error) {
      if (
        error instanceof PermanentError ||
        error instanceof ReauthRequiredError ||
        error instanceof QuotaExhaustedError
      ) {
        return { ok: false, reason: error.message };
      }
      throw error;
    }
  },
});
