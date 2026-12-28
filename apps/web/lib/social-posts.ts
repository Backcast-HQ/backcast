// The Posts tab (ADR 0052): one organic source at a time, never blended. What the account did by
// day with a marker on each day a post went out (and, on its own axis, a site or store series from
// its own source), the posts of the period ranked by a post metric at an age, and each category of
// a field over posts compared with the period before. Every number is read through the semantic
// layer; post names through the database's helpers. Captions are data, shown as text. Server only.
import { builtInReads, type QueryFlag, type RulesOf } from "@backcast/core";
import { postAccess } from "@backcast/connector-facebook-pages";
import {
  getBrand,
  handSetKey,
  listBrandConnections,
  listBrandFields,
  listBrandLookups,
  listLookupEntries,
  listSocialPosts,
  POST_SOURCES,
  streamCursor,
  type PostSource,
  type ScopedTx,
} from "@backcast/db";
import {
  compileLookup,
  getMetric,
  metricSources,
  QueryError,
  queryFlags,
  queryMetrics,
  type MetricResult,
} from "@backcast/semantic";
import { providerName } from "./connections.ts";
import { addDays, todayIn } from "./overview.ts";
import { POST_FORMATS } from "./report-view.ts";

export const POST_AGES = [1, 7, 30] as const;
export type PostAge = (typeof POST_AGES)[number];
export const DEFAULT_AGE: PostAge = 7;

export const POST_RANGES = { "30": 30, "90": 90, "180": 180 } as const;
export type PostRange = keyof typeof POST_RANGES;
export const DEFAULT_RANGE: PostRange = "90";

/** What the top posts rank by, at the age chosen. */
export const RANKS = {
  engagements: "Engagements",
  views: "Views",
  rate: "Engagement rate",
  reach: "Reach",
} as const;
export type Rank = keyof typeof RANKS;

/** The account metrics the timeline can draw, where the source reports them. */
const ACCOUNT_METRICS = [
  "social_views",
  "social_impressions",
  "social_video_views",
  "social_engagements",
  "social_platform_engagements",
  "followers_gained",
  "social_reach",
] as const;

/** The posts Top posts shows before "Show all": the rest are a button away. */
export const TOP_POSTS = 10;

export interface PostSourceOption {
  id: string;
  name: string;
  provider: PostSource;
}

export interface PostView {
  id: string;
  /** The caption's first line: data, shown as text. */
  caption: string | null;
  format: string | null;
  /** The format as people say it: Reel, Short, Text. */
  formatLabel: string;
  day: string;
  /** HH:MM in the brand's zone. */
  time: string;
  url: string | null;
  views: string | null;
  reach: string | null;
  engagements: string | null;
  rate: string | null;
  category: string | null;
  /** Set by hand on this post, so it wins over the field's rules. */
  handSet: boolean;
}

export interface CategoryView {
  name: string | null;
  posts: string | null;
  measured: string | null;
  views: string | null;
  engagements: string | null;
  rate: string | null;
  before: {
    posts: string | null;
    views: string | null;
    engagements: string | null;
    rate: string | null;
  };
}

export interface PostsTab {
  brand: { id: string; name: string; currency: string; timeZone: string };
  sources: PostSourceOption[];
  source: PostSourceOption | null;
  range: PostRange;
  age: PostAge;
  rank: Rank;
  from: string;
  to: string;
  access: { ok: true } | { ok: false; grant: string[] };
  metric: { key: string; label: string } | null;
  metrics: { key: string; label: string }[];
  site: { id: string; label: string } | null;
  sites: { id: string; label: string }[];
  field: { key: string; label: string } | null;
  fields: { key: string; label: string }[];
  timeline: {
    days: string[];
    account: (string | null)[];
    site: (string | null)[] | null;
    posts: number[];
    /** The account's flags on these days (ADR 0053): the brand's notes and its posts. */
    flags: QueryFlag[];
  };
  /** The period's posts by publish day, for the timeline's markers. */
  byDay: Record<string, PostView[]>;
  top: PostView[];
  categories: CategoryView[];
}

/** The hosts a platform's own post addresses are on (ADR 0054): a stored permalink links only there. */
const PERMALINK_HOSTS: Readonly<Record<string, readonly string[]>> = {
  instagram: ["www.instagram.com", "instagram.com"],
  tiktok: ["www.tiktok.com", "tiktok.com"],
};

/** The platform a post is on, as a link to it names it. */
export const POST_PLATFORMS: Readonly<Record<string, string>> = {
  "facebook-pages": "Facebook",
  instagram: "Instagram",
  "linkedin-pages": "LinkedIn",
  tiktok: "TikTok",
  youtube: "YouTube",
};

/**
 * Where a post is on its platform: built from its id where the id says (Facebook, LinkedIn,
 * YouTube), else the permalink the platform gave (ADR 0054), but only an https address on that
 * platform's own host. The permalink is data from the platform, never trusted as a place to send
 * someone; any other address gives no link.
 */
export function postUrl(
  provider: string,
  id: string,
  permalink: string | null = null,
): string | null {
  if (provider === "facebook-pages" && /^\d+_\d+$/.test(id))
    return `https://www.facebook.com/${id}`;
  if (provider === "linkedin-pages" && /^urn:li:(share|ugcPost):\d{1,30}$/.test(id)) {
    return `https://www.linkedin.com/feed/update/${id}`;
  }
  if (provider === "youtube" && /^[\w-]{6,20}$/.test(id)) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
  }
  const hosts = PERMALINK_HOSTS[provider];
  if (!hosts || permalink === null || permalink.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(permalink);
  } catch {
    return null;
  }
  const own =
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    hosts.includes(url.hostname);
  return own ? url.href : null;
}

const firstLine = (text: string | null) => {
  const line =
    text
      ?.split(/\r?\n/)
      .find((l) => l.trim() !== "")
      ?.trim() ?? null;
  return line === null || line === "" ? null : line;
};

const pick = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;

/** The GA4 channel group of sessions from organic social, which the site series reads. */
export const SOCIAL_CHANNEL = "Organic Social";

/** Each value of one metric by post id, from a query split by `post.id`. */
function byPost(result: MetricResult, metric: string): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const row of result.rows) {
    const id = row.dimensions?.["post.id"];
    if (id) out.set(id, row.values[metric] ?? null);
  }
  return out;
}

/**
 * The fields a brand can sort posts by: those reading a post's dimensions or a lookup on posts. To a
 * client (`shared`, ADR 0060) only the brand's own, never one the whole workspace shares.
 */
async function postFields(
  tx: ScopedTx,
  brandId: string,
  reader: "internal" | "shared",
): Promise<{ key: string; label: string }[]> {
  const fields = (await listBrandFields(tx, brandId)).filter((f) => f.enabled);
  // A workspace lookup only on a source the brand has in reports, as the report pickers offer them
  // (pickerLookups): one on another names another brand's.
  const has = new Set(
    (await listBrandConnections(tx, brandId)).filter((c) => c.inReports).map((c) => c.provider),
  );
  const lookups = (await listBrandLookups(tx, brandId)).filter(
    (l) => l.archivedAt === null && (!l.template || has.has(l.source)),
  );
  const handSet = new Set(fields.flatMap((f) => POST_SOURCES.map((s) => handSetKey(f.key, s))));
  const offered = (shared: boolean) => reader === "internal" || !shared;
  const postLookups = lookups.filter(
    (l) => l.dimension === "post.id" && !handSet.has(l.key) && offered(l.template),
  );
  const byKey = new Map<string, RulesOf>([
    ...fields.map((f) => [f.key, f] as const),
    ...lookups.map(
      (l) =>
        [
          l.key,
          compileLookup({
            source: l.source,
            dimension: l.dimension,
            fallback: l.fallback,
            entries: [],
          }),
        ] as const,
    ),
  ]);
  const overPosts = fields.filter(
    (f) =>
      offered(f.source === "template") &&
      builtInReads(byKey, f.key).some((r) => r.startsWith("post.")),
  );
  return [
    ...overPosts.map((f) => ({ key: f.key, label: f.label })),
    ...postLookups.map((l) => ({ key: l.key, label: l.label })),
  ].sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * The Posts tab for a brand, as the URL's choices ask for it. Someone can delete the field it sorts
 * by after the fields are listed and before the queries read them, which refuses the query. It's
 * loaded once more then, from the fields there are now.
 */
export async function loadPostsTab(
  ...args: Parameters<typeof readPostsTab>
): Promise<PostsTab | null> {
  try {
    return await readPostsTab(...args);
  } catch (error) {
    if (!(error instanceof QueryError)) throw error;
    return readPostsTab(...args);
  }
}

async function readPostsTab(
  tx: ScopedTx,
  brandId: string,
  query: Record<string, string | undefined>,
  now: Date,
  reader: "internal" | "shared",
): Promise<PostsTab | null> {
  const brand = await getBrand(tx, brandId);
  if (!brand) return null;
  const zone = brand.reportingTimeZone;
  const connections = (await listBrandConnections(tx, brandId)).filter((c) => c.inReports);
  const sources: PostSourceOption[] = connections.flatMap((c) =>
    (POST_SOURCES as readonly string[]).includes(c.provider)
      ? [{ id: c.id, name: c.name, provider: c.provider as PostSource }]
      : [],
  );
  const source = sources.find((s) => s.id === query.source) ?? sources[0] ?? null;
  const range = pick(query.range, Object.keys(POST_RANGES) as PostRange[], DEFAULT_RANGE);
  const age = Number(pick(query.age, POST_AGES.map(String), String(DEFAULT_AGE))) as PostAge;
  const rank = pick(query.rank, Object.keys(RANKS) as Rank[], "engagements");
  const to = addDays(todayIn(zone, now), -1);
  const from = addDays(to, -(POST_RANGES[range] - 1));
  const fields = await postFields(tx, brandId, reader);
  const field = fields.find((f) => f.key === query.field) ?? fields[0] ?? null;
  const sites = connections.flatMap((c) =>
    c.provider === "ga4"
      ? [{ id: c.id, label: `Sessions from organic social · ${c.name}` }]
      : c.provider === "shopify"
        ? [{ id: c.id, label: `Orders · ${c.name}` }]
        : [],
  );
  const site = sites.find((s) => s.id === query.site) ?? null;
  const empty: PostsTab = {
    brand: { id: brand.id, name: brand.name, currency: brand.reportingCurrency, timeZone: zone },
    sources,
    source,
    range,
    age,
    rank,
    from,
    to,
    access: { ok: true },
    metric: null,
    metrics: [],
    site,
    sites,
    field,
    fields,
    timeline: { days: [], account: [], site: null, posts: [], flags: [] },
    byDay: {},
    top: [],
    categories: [],
  };
  if (!source) return empty;

  const metrics = ACCOUNT_METRICS.filter((k) => metricSources(k)?.includes(source.provider)).map(
    (key) => ({ key, label: getMetric(key)?.label ?? key }),
  );
  const metric = metrics.find((m) => m.key === query.metric) ?? metrics[0] ?? null;
  const access =
    source.provider === "youtube"
      ? ({ ok: true } as const)
      : postAccess(await streamCursor(tx, source.id, "post_snapshots"));
  const base = { brandId, from, to, now, connectionIds: [source.id] };

  // The timeline: the account metric and the posts published, by day.
  const daily = await queryMetrics(tx, {
    ...base,
    granularity: "day",
    metrics: [...(metric ? [metric.key] : []), "social_posts_published"],
  });
  const days = daily.rows.map((r) => r.from);
  // The flags of this account (ADR 0053): the team reads internal notes too, a client never.
  const { flags } = await queryFlags(tx, {
    brandId,
    from,
    to,
    kinds: true,
    sources: [source.provider],
    connectionIds: [source.id],
    reader,
    completeThrough: daily.completeThrough,
  });
  const siteDaily = site
    ? await queryMetrics(tx, {
        ...base,
        connectionIds: [site.id],
        granularity: "day",
        metrics: [
          connections.find((c) => c.id === site.id)?.provider === "ga4" ? "sessions" : "orders",
        ],
        ...(connections.find((c) => c.id === site.id)?.provider === "ga4"
          ? { filter: { dimension: "web.channel_group", values: [SOCIAL_CHANNEL] } }
          : {}),
      })
    : null;
  const siteKey = siteDaily ? (Object.keys(siteDaily.rows[0]?.values ?? {})[0] ?? null) : null;
  const siteByDay = new Map(
    (siteDaily?.rows ?? []).map((r) => [r.from, siteKey ? (r.values[siteKey] ?? null) : null]),
  );

  // Each post's numbers at the age, through the semantic layer, split by post.
  const views = `post_views_${age}d`;
  const reach = `post_reach_${age}d`;
  const engagements = `post_engagements_${age}d`;
  const rate = `post_engagement_rate_${age}d`;
  const postMetrics = [views, engagements, rate, ...(source.provider === "youtube" ? [] : [reach])];
  const perPost = await queryMetrics(tx, {
    ...base,
    granularity: "total",
    groupBy: "post.id",
    metrics: postMetrics,
  });

  // Each post's category in the field, one query per category (a field is one value per post).
  const category = new Map<string, string | null>();
  const categories: CategoryView[] = [];
  if (field) {
    const by = {
      granularity: "total" as const,
      groupBy: field.key,
      metrics: [
        "social_posts_published",
        `posts_measured_${age}d`,
        `post_views_per_post_${age}d`,
        `post_engagements_per_post_${age}d`,
        rate,
      ],
    };
    const length = POST_RANGES[range];
    const current = await queryMetrics(tx, { ...base, ...by });
    const before = await queryMetrics(tx, {
      ...base,
      ...by,
      from: addDays(from, -length),
      to: addDays(from, -1),
    });
    const value = (r: MetricResult, name: string | null, key: string) =>
      r.rows.find((row) => (row.dimensions?.[field.key] ?? null) === name)?.values[key] ?? null;
    const names = [...new Set(current.rows.map((r) => r.dimensions?.[field.key] ?? null))];
    for (const name of names) {
      categories.push({
        name,
        posts: value(current, name, "social_posts_published"),
        measured: value(current, name, `posts_measured_${age}d`),
        views: value(current, name, `post_views_per_post_${age}d`),
        engagements: value(current, name, `post_engagements_per_post_${age}d`),
        rate: value(current, name, rate),
        before: {
          posts: value(before, name, "social_posts_published"),
          views: value(before, name, `post_views_per_post_${age}d`),
          engagements: value(before, name, `post_engagements_per_post_${age}d`),
          rate: value(before, name, rate),
        },
      });
      const members = await queryMetrics(tx, {
        ...base,
        granularity: "total",
        groupBy: "post.id",
        metrics: ["social_posts_published"],
        filter: { dimension: field.key, values: [name] },
      });
      for (const row of members.rows) {
        const id = row.dimensions?.["post.id"];
        if (id) category.set(id, name);
      }
    }
    categories.sort(
      (a, b) =>
        Number(b.posts ?? 0) - Number(a.posts ?? 0) || (a.name ?? "").localeCompare(b.name ?? ""),
    );
  }
  // Posts named by hand in the field's lookup for this source.
  const handSet = new Set<string>();
  if (field) {
    const lookup = (await listBrandLookups(tx, brandId)).find(
      (l) => l.key === handSetKey(field.key, source.provider) && !l.template,
    );
    for (const e of lookup ? await listLookupEntries(tx, lookup.id) : []) handSet.add(e.key);
  }

  const listed = await listSocialPosts(tx, { connectionId: source.id, from, to, timeZone: zone });
  const of = (m: string) => byPost(perPost, m);
  const [v, r, e, t] = [of(views), of(reach), of(engagements), of(rate)];
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const posts: PostView[] = listed.map((p) => ({
    id: p.postId,
    caption: firstLine(p.caption),
    format: p.format,
    formatLabel: POST_FORMATS[p.format ?? ""] ?? p.format ?? "Post",
    day: p.day,
    time: time.format(p.publishedAt),
    url: postUrl(source.provider, p.postId, p.permalink),
    views: v.get(p.postId) ?? null,
    reach: r.get(p.postId) ?? null,
    engagements: e.get(p.postId) ?? null,
    rate: t.get(p.postId) ?? null,
    category: category.get(p.postId) ?? null,
    handSet: handSet.has(p.postId),
  }));
  const byDay: Record<string, PostView[]> = {};
  for (const p of posts) (byDay[p.day] ??= []).push(p);
  const rankOf = (p: PostView) => {
    const value = { engagements: p.engagements, views: p.views, rate: p.rate, reach: p.reach }[
      rank
    ];
    return value === null ? -Infinity : Number(value);
  };
  // Every post of the period, ranked: the page shows the first TOP_POSTS until asked for the rest.
  const top = [...posts].sort((a, b) => rankOf(b) - rankOf(a) || (a.day < b.day ? 1 : -1));

  return {
    ...empty,
    access,
    metric,
    metrics,
    timeline: {
      days,
      account: daily.rows.map((row) => (metric ? (row.values[metric.key] ?? null) : null)),
      site: site ? days.map((d) => siteByDay.get(d) ?? null) : null,
      posts: daily.rows.map((row) => Number(row.values.social_posts_published ?? 0)),
      flags,
    },
    byDay,
    top,
    categories,
  };
}

/** The source's name with its platform: "Demo Page · Facebook Pages". */
export const sourceLabel = (s: PostSourceOption) => `${s.name} · ${providerName(s.provider)}`;
