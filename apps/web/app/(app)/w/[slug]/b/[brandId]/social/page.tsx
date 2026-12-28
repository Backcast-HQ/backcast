import { Alert, Button, Card, CardTitle, formatValue, Select } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { PostCategory } from "../../../../../../../components/social/post-category.tsx";
import { PostNumbers } from "../../../../../../../components/social/post-numbers.tsx";
import { ShowFirst } from "../../../../../../../components/social/show-first.tsx";
import { PostsTimeline } from "../../../../../../../components/social/posts-timeline.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import {
  loadPostsTab,
  POST_AGES,
  POST_PLATFORMS,
  POST_RANGES,
  RANKS,
  sourceLabel,
  TOP_POSTS,
  type PostsTab,
} from "../../../../../../../lib/social-posts.ts";
import { isClient, pageReader } from "../../../../../../../lib/clients.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { providerName } from "../../../../../../../lib/connections.ts";
import { readOnly } from "../../../../../../../lib/workspace-access.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import { canShareNotes } from "../../../../../../../lib/notes.ts";

export const metadata: Metadata = { title: "Social posts" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const ageLabel = (age: number) => (age === 1 ? "1 day" : `${age} days`);
const RANGE_LABELS: Record<keyof typeof POST_RANGES, string> = {
  "30": "Last 30 days",
  "90": "Last 90 days",
  "180": "Last 180 days",
};
/** What a hand-set category grant names, said plainly. */
const SCOPE_WORDS: Record<string, string> = {
  pages_read_engagement: "read the Page's posts and their engagement",
  read_insights: "read the Page's insights",
  instagram_basic: "read the account's posts",
  instagram_manage_insights: "read the account's insights",
  r_organization_social: "read the page's posts and their statistics",
};
/** Where a source's grant is given again: LinkedIn's page app, or Meta for the rest. */
const SIGN_IN: Record<string, string> = { "linkedin-pages": "LinkedIn" };

/** A label above its control, two to a row on a phone. */
function Control({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 sm:w-48">
      <label htmlFor={id} className="text-xs text-text-2">
        {label}
      </label>
      {children}
    </div>
  );
}

/**
 * A brand's organic posts (ADR 0052): one source at a time, never blended. What the account did by
 * day beside what went out, the period's top posts at the same age, and each category of a field
 * over posts against the period before. The controls are a plain GET form, so the view is a URL.
 */
export default async function SocialPostsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/social">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const query = Object.fromEntries(
    Object.entries(await searchParams).map(([k, v]) => [k, one(v)]),
  ) as Record<string, string | undefined>;
  const locale = pickLocale((await headers()).get("accept-language"));
  const client = isClient(ctx.workspace.role);
  const tab = await inWorkspace(
    ctx,
    (tx) => loadPostsTab(tx, brandId, query, appNow(), pageReader(ctx.workspace.role, true)),
    { clients: "read" },
  );
  if (!tab) notFound();
  const writable = !client && (await readOnly(ctx.workspace)) === null;
  const canSet = canAddBrands(ctx.workspace.role) && writable;
  const base = workspacePath(ctx.workspace.slug, `/b/${brandId}`);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {tab.brand.name}
          </Link>
        }
        title="Social posts"
      />
      {tab.source ? (
        <PostsBody
          tab={tab}
          query={query}
          locale={locale}
          slug={ctx.workspace.slug}
          base={base}
          canSet={canSet}
          writable={writable}
          canShare={canShareNotes(ctx.workspace.role)}
          client={client}
        />
      ) : client ? (
        <Card className="flex flex-col items-start gap-3">
          <CardTitle>No social accounts yet</CardTitle>
          <p className="text-sm text-text-2">
            What {tab.brand.name} posts will show here once the team connects its accounts.
          </p>
        </Card>
      ) : (
        <Card className="flex flex-col items-start gap-3">
          <CardTitle>No social accounts yet</CardTitle>
          <p className="text-sm text-text-2">
            Connect a Facebook Page, an Instagram account or a YouTube channel to see what went out
            beside how the account did.
          </p>
          <Button asChild size="sm">
            <Link href={`${base}/connections/new`}>Add a connection</Link>
          </Button>
        </Card>
      )}
    </div>
  );
}

function PostsBody({
  tab,
  query,
  locale,
  slug,
  base,
  canSet,
  writable,
  canShare,
  client,
}: {
  tab: PostsTab;
  /** The page's own address, as asked for. */
  query: Readonly<Record<string, string | undefined>>;
  locale: string | undefined;
  slug: string;
  base: string;
  canSet: boolean;
  /** Whether the workspace takes changes: a note can be added from the timeline. */
  writable: boolean;
  /** Owners and admins share notes, and change or delete shared ones. */
  canShare: boolean;
  /** A client (ADR 0060) isn't pointed at connections and fields, which aren't theirs to open. */
  client: boolean;
}) {
  const source = tab.source;
  if (!source) return null;
  const dayLabel = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const label = (day: string) => dayLabel.format(new Date(`${day}T00:00:00Z`));
  const hasReach = source.provider !== "youtube";
  const fmt = (v: string | null, unit: "count" | "percent") =>
    formatValue(v, {
      unit,
      currency: tab.brand.currency,
      locale,
      decimals: unit === "count" ? 0 : undefined,
    }) ?? "No value";
  const choices = tab.categories.flatMap((c) => (c.name === null ? [] : [c.name]));
  return (
    <>
      <form method="get" className="grid grid-cols-2 items-end gap-2.5 sm:flex sm:flex-wrap">
        <Control id="posts-source" label="Account">
          <Select id="posts-source" name="source" defaultValue={source.id}>
            {tab.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {sourceLabel(s)}
              </option>
            ))}
          </Select>
        </Control>
        <Control id="posts-range" label="Published in">
          <Select id="posts-range" name="range" defaultValue={tab.range}>
            {Object.entries(RANGE_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Control>
        <Control id="posts-age" label="Measured at">
          <Select id="posts-age" name="age" defaultValue={String(tab.age)}>
            {POST_AGES.map((a) => (
              <option key={a} value={a}>
                {ageLabel(a)} old
              </option>
            ))}
          </Select>
        </Control>
        <Control id="posts-metric" label="Account metric">
          <Select id="posts-metric" name="metric" defaultValue={tab.metric?.key ?? ""}>
            {tab.metrics.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </Select>
        </Control>
        <Control id="posts-site" label="Beside it">
          <Select id="posts-site" name="site" defaultValue={tab.site?.id ?? ""}>
            <option value="">Nothing</option>
            {tab.sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
        </Control>
        <Control id="posts-rank" label="Rank posts by">
          <Select id="posts-rank" name="rank" defaultValue={tab.rank}>
            {Object.entries(RANKS)
              .filter(([k]) => hasReach || k !== "reach")
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </Select>
        </Control>
        {tab.fields.length > 0 ? (
          <Control id="posts-field" label="Categories">
            <Select id="posts-field" name="field" defaultValue={tab.field?.key ?? ""}>
              {tab.fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </Select>
          </Control>
        ) : null}
        <Button type="submit" variant="secondary" className="col-span-2 sm:col-span-1">
          Show
        </Button>
      </form>

      {tab.access.ok || client ? null : (
        <Alert tone="warning">
          Backcast can&apos;t read the post insights of {source.name}, so its posts have no numbers
          yet; the account&apos;s own totals still sync. Sign in with{" "}
          {SIGN_IN[source.provider] ?? "Meta"} again and allow Backcast to{" "}
          {tab.access.grant.map((g) => SCOPE_WORDS[g] ?? g).join(" and ")} (
          {tab.access.grant.join(", ")}).{" "}
          <Link href={`${base}/connections`} className="underline underline-offset-2">
            Go to Connections
          </Link>
        </Alert>
      )}

      <Card className="flex flex-col gap-4">
        <CardTitle>Activity</CardTitle>
        <p className="text-sm text-text-2">
          What {source.name} did each day, with a dot on each day a post went out. A day&apos;s
          numbers count every post ever made and more, so they show what went out beside a rise,
          never which post caused it.
        </p>
        <PostsTimeline
          days={tab.timeline.days}
          labels={tab.timeline.days.map(label)}
          account={
            tab.metric
              ? { label: tab.metric.label, unit: "count", values: tab.timeline.account }
              : null
          }
          site={
            tab.site && tab.timeline.site
              ? { label: tab.site.label, values: tab.timeline.site }
              : null
          }
          posts={tab.timeline.posts}
          byDay={tab.byDay}
          age={tab.age}
          hasReach={hasReach}
          currency={tab.brand.currency}
          locale={locale}
          flags={tab.timeline.flags}
          sourceNames={Object.fromEntries(
            [...new Set(tab.timeline.flags.flatMap((f) => (f.source ? [f.source] : [])))].map(
              (s) => [s, providerName(s)],
            ),
          )}
          notes={writable ? { slug, brandId: tab.brand.id, canShare } : undefined}
        />
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>Top posts</CardTitle>
        <p className="text-sm text-text-2">
          Posts published {RANGE_LABELS[tab.range].toLowerCase()}, by{" "}
          {RANKS[tab.rank].toLowerCase()} {ageLabel(tab.age)} after they went out. A post younger
          than that has no value yet.
        </p>
        {tab.top.length === 0 ? (
          <p className="text-sm text-text-2">No posts in this period.</p>
        ) : (
          <ShowFirst
            first={TOP_POSTS}
            noun="posts"
            listLabel="Top posts"
            param="posts"
            kept={query}
            startAll={query.posts === "all"}
            moreId="more-posts"
          >
            {tab.top.map((p, i) => (
              <li
                key={p.id}
                {...(i === TOP_POSTS ? { id: "more-posts", tabIndex: -1 } : {})}
                className="flex flex-col gap-2 py-3 sm:grid sm:grid-cols-[2rem_1fr_minmax(0,22rem)] sm:gap-4"
              >
                <span className="hidden font-mono text-sm text-text-2 sm:block">{i + 1}</span>
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="line-clamp-2 text-sm text-text">
                    <span className="sr-only">{i + 1}. </span>
                    {p.caption ?? "(no caption)"}
                  </p>
                  <p className="text-xs text-text-2">
                    {label(p.day)} {p.time} · {p.formatLabel}
                    {tab.field ? (
                      <>
                        {" · "}
                        {p.category ?? "(not set)"}
                        {p.handSet ? " (set by hand)" : ""}
                      </>
                    ) : null}
                    {p.url ? (
                      <>
                        {" · "}
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline underline-offset-2"
                        >
                          Open
                          <span className="sr-only">
                            {" "}
                            this post on {POST_PLATFORMS[source.provider] ?? sourceLabel(source)}
                          </span>
                        </a>
                      </>
                    ) : null}
                  </p>
                  {tab.field && canSet ? (
                    <PostCategory
                      slug={slug}
                      brandId={tab.brand.id}
                      connectionId={source.id}
                      field={tab.field}
                      postId={p.id}
                      category={p.category}
                      handSet={p.handSet}
                      choices={choices}
                    />
                  ) : null}
                </div>
                <PostNumbers
                  post={p}
                  age={tab.age}
                  hasReach={hasReach}
                  currency={tab.brand.currency}
                  locale={locale}
                />
              </li>
            ))}
          </ShowFirst>
        )}
      </Card>

      <Card className="flex flex-col gap-4">
        <CardTitle>By category</CardTitle>
        {tab.field === null && client ? (
          <p className="text-sm text-text-2">The team hasn&apos;t sorted posts into categories.</p>
        ) : tab.field === null ? (
          <p className="text-sm text-text-2">
            Sort posts into your own categories with a field over posts: a caption&apos;s hashtag,
            the format, the weekday.{" "}
            <Link href={`${base}/fields`} className="underline underline-offset-2">
              Make one on the Fields page
            </Link>
            .
          </p>
        ) : (
          <>
            <p className="text-sm text-text-2">
              {tab.field.label}: posts published, and per post at {ageLabel(tab.age)}, against the{" "}
              {POST_RANGES[tab.range]} days before.
            </p>
            <div
              className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0"
              tabIndex={0}
              role="region"
              aria-label={`${tab.field.label}, by category`}
            >
              <table className="w-full min-w-[34rem] text-sm">
                <caption className="sr-only">
                  {tab.field.label} of {source.name}&apos;s posts
                </caption>
                <thead>
                  <tr className="text-left text-xs text-text-2">
                    <th scope="col" className="py-2 pr-3 font-medium">
                      Category
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Posts
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Views per post
                    </th>
                    <th scope="col" className="py-2 pr-3 text-right font-medium">
                      Engagements per post
                    </th>
                    <th scope="col" className="py-2 text-right font-medium">
                      Engagement rate
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {tab.categories.map((c) => (
                    <tr key={c.name ?? "(not set)"}>
                      <th scope="row" className="py-2 pr-3 text-left font-medium">
                        {c.name ?? "(not set)"}
                      </th>
                      {(
                        [
                          [c.posts, c.before.posts, "count"],
                          [c.views, c.before.views, "count"],
                          [c.engagements, c.before.engagements, "count"],
                          [c.rate, c.before.rate, "percent"],
                        ] as const
                      ).map(([now, before, unit], i) => (
                        <td
                          key={i}
                          className="py-2 pr-3 text-right font-mono tabular-nums last:pr-0"
                        >
                          <div>{fmt(now, unit)}</div>
                          <div className="text-xs text-text-2">was {fmt(before, unit)}</div>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>
    </>
  );
}
