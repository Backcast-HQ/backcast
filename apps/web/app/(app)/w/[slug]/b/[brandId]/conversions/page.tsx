import {
  getBrand,
  getCallRailLeads,
  getLeadActions,
  getLeadEvents,
  getPurchaseActions,
  listBrandConnections,
  listReports,
} from "@backcast/db";
import {
  conversionBreakdown,
  listKeyEvents,
  queryMetrics,
  type ConversionActionLine,
  type ConversionSource,
} from "@backcast/semantic";
import { Alert, Badge, Button, Card, formatValue, Select } from "@backcast/ui";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import {
  LEAD_FORM_ID,
  PURCHASE_FORM_ID,
  PurchaseActionsForm,
} from "../../../../../../../components/purchase-actions-form.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { providerName } from "../../../../../../../lib/connections.ts";
import {
  actionKey,
  actionLabel,
  byCategory,
  categoryLabel,
  doubleCounts,
  formatCount,
  isUncategorised,
  reconciliation,
  share,
} from "../../../../../../../lib/conversions.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import type { QueryWarning } from "@backcast/core";
import { emptyLabel, removedByRetention, removedFor } from "../../../../../../../lib/retention.ts";
import { warningNotices } from "../../../../../../../lib/notices.ts";
import { formatDays, todayIn } from "../../../../../../../lib/overview.ts";
import {
  monthLabel,
  monthSpan,
  parseReportView,
  recentMonths,
} from "../../../../../../../lib/report.ts";
import { canAddBrands } from "../../../../../../../lib/tenancy-forms.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";
import {
  changeBrandPart,
  resetDashboardToType,
  saveCallRailLeads,
  saveLeadActions,
  saveLeadEvents,
  savePurchaseActions,
} from "./actions.ts";
import { LeadEventsForm } from "../../../../../../../components/conversions/lead-events-form.tsx";
import { CallRailLeadsForm } from "../../../../../../../components/conversions/callrail-leads-form.tsx";
import { callRailLeadsWords } from "../../../../../../../lib/callrail-leads.ts";
import {
  hasLeads,
  hasSales,
  partChanged,
  STARTER_FOR,
} from "../../../../../../../lib/business-types.ts";
import {
  AddPart,
  BrandPart,
  DashboardChoice,
} from "../../../../../../../components/conversions/brand-parts.tsx";
import { readOnly } from "../../../../../../../lib/workspace-access.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { SaidOnArrival } from "../../../../../../../components/said-on-arrival.tsx";

export const metadata: Metadata = { title: "Conversions" };

/** How each platform words the actions that overlap the counted ones, and why they aren't added. */
const OVERLAPPING: Readonly<Record<string, { title: string; label: string; why: string }>> = {
  "meta-ads": {
    title: "Other types Meta reports",
    label: "Other Meta types",
    why: "The same conversions as above, seen by one source (the pixel, the app, offline), and custom conversions, each a filtered slice of one pixel event. They overlap the counted ones, so they aren't added up.",
  },
  "tiktok-ads": {
    title: "Other types TikTok reports",
    label: "Other TikTok types",
    why: "The event each ad group optimizes for: a purchase in one ad group, a form in the next. Wherever it's a purchase, it counts the purchases above again, so it isn't added up.",
  },
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * What a brand counts: its halves, online sales and leads, each on or off (a brand keeps one), and
 * where each comes from. For one complete month it shows every Google Ads, Meta, TikTok and
 * LinkedIn conversion action, its category, count, share and value, and whether Google's actions
 * add up to its own total. Owners and admins tick which actions count as purchases (ADR 0016) and
 * which of Google's count as ad leads (ADR 0032); the page says what the purchases add up to, and
 * where they'd count the same purchase twice. A brand with leads picks which Google Analytics key
 * events count as one here too, with or without ad accounts. Action and account names are
 * platform data, rendered as text only.
 */
export default async function ConversionsPage({
  params,
  searchParams,
}: PageProps<"/w/[slug]/b/[brandId]/conversions">) {
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const now = appNow();
  const query = await searchParams;
  // After a change of type: "reset" when the Dashboard followed it, "ask" when it was edited, and
  // "changed" when a reset was refused because the Dashboard was saved after the choice was shown.
  const dashboard = query.dashboard;
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const today = todayIn(brand.reportingTimeZone, now);
    const { month } = parseReportView(query, today);
    const span = monthSpan(month);
    const breakdown = await conversionBreakdown(tx, { brandId, ...span, now });
    const chosen = await getPurchaseActions(tx, brandId);
    const leadActions = await getLeadActions(tx, brandId);
    // What the choice adds up to, read the way reports, targets and the API read it.
    const attributed =
      chosen.length > 0
        ? await queryMetrics(tx, {
            brandId,
            metrics: ["orders", "revenue"],
            ...span,
            granularity: "total",
            revenueScope: "attributed",
            now,
          })
        : null;
    // The GA4 key events that count as leads, for a brand that counts them.
    const leadEvents = hasLeads(brand.businessType)
      ? {
          chosen: (await getLeadEvents(tx, brandId)) ?? [],
          seen: await listKeyEvents(tx, brandId, { now }),
        }
      : null;
    // CallRail's calls and forms as leads (ADR 0049), for a brand with a CallRail connection or a
    // choice saved before one went.
    const callrailChosen = hasLeads(brand.businessType)
      ? await getCallRailLeads(tx, brandId)
      : null;
    const callrail =
      callrailChosen &&
      (callrailChosen.calls !== "none" ||
        callrailChosen.forms !== "none" ||
        (await listBrandConnections(tx, brandId)).some((c) => c.provider === "callrail"))
        ? callrailChosen
        : null;
    const asking = dashboard === "ask" || dashboard === "changed";
    const shown = asking ? (await listReports(tx, brandId)).find((r) => r.dashboard) : undefined;
    return {
      shown,
      brand,
      role,
      today,
      month,
      span,
      breakdown,
      chosen,
      leadActions,
      attributed,
      leadEvents,
      callrail,
    };
  });
  if (!data) notFound();
  const {
    brand,
    today,
    month,
    span,
    breakdown,
    chosen,
    leadActions,
    attributed,
    leadEvents,
    callrail,
    shown: dashboardShown,
  } = data;
  const editable = canAddBrands(data.role);
  // A read-only workspace can't save, so it isn't offered a reset.
  const canReset = editable && (await readOnly(ctx.workspace)) === null;
  const sales = hasSales(brand.businessType);
  const counting = hasLeads(brand.businessType);
  const part = (name: "sales" | "leads", on: boolean) =>
    changeBrandPart.bind(null, ctx.workspace.slug, brand.id, name, on);
  const picked = new Set(chosen.map(actionKey));
  const leads = new Set(leadActions.map(actionKey));
  // Shown with saved choices too, so a month without Google's conversions can still clear them.
  const google =
    leadActions.length > 0 || breakdown.sources.some((s) => s.provider === "google-ads");
  const onPage = new Set(
    breakdown.sources.flatMap((s) =>
      s.actions.map((l) => actionKey({ connectionId: s.connectionId, actionId: l.actionId })),
    ),
  );
  const offPage = chosen.filter((a) => !onPage.has(actionKey(a))).length;
  const doubles = doubleCounts(breakdown.sources, chosen);
  const values = attributed?.rows[0]?.values ?? {};
  const overlap = attributed?.warnings.some((w) => w.code === "attribution_overlap") ?? false;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);
  const shown = breakdown.completeThrough < span.to ? breakdown.completeThrough : span.to;
  const window =
    shown >= span.from ? formatDays(span.from, shown, locale) : monthLabel(month, locale);
  // A month the data retention setting removed says so, not "No data" (ADR 0025).
  const removed = removedByRetention(breakdown.warnings);
  const empty = emptyLabel(removed, span.to);
  // Said instead of "no conversions" when the month is gone.
  const gone = removedFor(removed, span.to);
  // Missing exchange rates and removed days, worded as everywhere else; syncing behind is the
  // alert above.
  const notices = warningNotices(
    breakdown.warnings.flatMap<QueryWarning>((w) =>
      w.code === "missing_fx_rate"
        ? [w]
        : w.code === "data_retention"
          ? [{ code: w.code, months: w.months, removed_before: w.removedBefore }]
          : [],
    ),
    (k) => k,
    locale,
  );

  const purchasesCard = (
    <Card className="flex flex-col gap-3" role="region" aria-labelledby="purchases-title">
      <h3 id="purchases-title" className="font-display text-lg font-bold">
        Purchases from ad platforms
      </h3>
      <p className="text-sm text-text-2">
        Attributed orders and revenue, and the ROAS and cost per order built on them, count only the
        actions chosen as purchases, wherever they&apos;re read: reports, targets and the API.
        {editable ? " Tick them in the tables below, then save." : ""}
      </p>
      {chosen.length === 0 ? (
        <Alert tone="warning">
          No purchase actions chosen yet, so attributed orders and revenue have no source.
        </Alert>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm sm:max-w-md">
            <div>
              <dt className="text-muted">Attributed orders</dt>
              <dd className="tabular font-mono text-lg">
                {values.orders != null ? formatCount(values.orders, locale) : empty}
              </dd>
            </div>
            <div>
              <dt className="text-muted">Attributed revenue</dt>
              <dd className="tabular font-mono text-lg">
                {(values.revenue != null
                  ? formatValue(values.revenue, {
                      unit: "currency",
                      currency: breakdown.currency,
                      locale,
                    })
                  : null) ?? empty}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-muted">
            {chosen.length} {chosen.length === 1 ? "action" : "actions"} chosen
            {offPage > 0
              ? `, ${offPage} of them not listed below (${gone ? gone.toLowerCase() : `no conversions in ${window}`}, or on an account out of reports)`
              : ""}
            .
            {overlap
              ? " They're on more than one ad platform, and each credits itself, so a purchase both claim counts twice in this sum."
              : ""}
          </p>
        </>
      )}
      {doubles.length > 0 ? (
        <Alert tone="warning">
          <div className="flex flex-col gap-1.5">
            <p className="font-semibold">
              {doubles.some((d) => d.certain)
                ? "Some chosen actions count the same purchases twice"
                : "Some chosen actions may count the same purchases twice"}
            </p>
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {doubles.map((d) => (
                <li key={d.text}>{d.text}</li>
              ))}
            </ul>
          </div>
        </Alert>
      ) : null}
    </Card>
  );

  return (
    <>
      <PageHeader
        eyebrow={
          <Link href={base} className="underline-offset-2 hover:underline">
            {brand.name}
          </Link>
        }
        title="Conversions"
      />
      {dashboardShown && canReset ? (
        <DashboardChoice
          kind={STARTER_FOR[brand.businessType]}
          changed={dashboard === "changed"}
          reset={resetDashboardToType.bind(
            null,
            ctx.workspace.slug,
            brand.id,
            dashboardShown.updatedAt.toISOString(),
          )}
          keepHref={`${base}/conversions`}
        />
      ) : null}
      {dashboard === "reset" ? (
        <SaidOnArrival
          message={`The Dashboard is now the starter for ${STARTER_FOR[brand.businessType]}, and the Overview shows it.`}
        />
      ) : null}
      <form method="get" className="flex flex-wrap items-end gap-2.5">
        <label className="flex min-w-0 flex-col gap-1 text-xs text-text-2 sm:w-48">
          Month
          <Select name="month" defaultValue={month}>
            {recentMonths(today).map((m) => (
              <option key={m} value={m}>
                {monthLabel(m, locale)}
              </option>
            ))}
          </Select>
        </label>
        <Button type="submit" variant="secondary" className="h-10">
          Show
        </Button>
      </form>
      <div className="flex flex-col gap-1">
        <p className="text-sm text-text-2">
          {window}
          <span className="text-muted">
            {" "}
            · {breakdown.currency} · {breakdown.timeZone.replaceAll("_", " ")}
          </span>
        </p>
        <p className="text-xs text-muted">
          The currency and time zone were set when the brand was added. Changing them would recount
          every day already reported, so it isn&apos;t offered yet.
        </p>
      </div>
      {breakdown.completeThrough < span.to ? (
        <Alert tone="warning">
          {breakdown.completeThrough < span.from
            ? "Nothing in this month has finished syncing yet."
            : `Some sources have only synced through ${formatDays(breakdown.completeThrough, breakdown.completeThrough, locale)}, so this month isn't complete yet.`}
        </Alert>
      ) : null}
      {notices.length > 0 ? (
        <Alert tone="warning">
          <ul className="flex flex-col gap-1">
            {notices.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {sales ? (
        <BrandPart
          id="online-sales"
          title="Online sales"
          remove={
            editable && counting
              ? {
                  label: "Remove online sales",
                  action: part("sales", false),
                  removed: partChanged("sales", false),
                }
              : null
          }
          intro={
            <>
              Revenue, orders and average order value come from the brand&apos;s Shopify store.
              Connect it on the{" "}
              <Link
                href={`${base}/connections`}
                className="text-action underline underline-offset-2"
              >
                Connections
              </Link>{" "}
              page.
            </>
          }
        >
          {breakdown.sources.length > 0 || chosen.length > 0 ? purchasesCard : null}
        </BrandPart>
      ) : (
        <AddPart
          editable={editable}
          action={part("sales", true)}
          added={partChanged("sales", true)}
          label="Add online sales"
          help="For a brand that also sells online: revenue and orders join its Overview and reports."
        />
      )}
      {counting ? (
        <BrandPart
          id="leads"
          title="Leads"
          remove={
            editable && sales
              ? {
                  label: "Remove leads",
                  action: part("leads", false),
                  removed: partChanged("leads", false),
                }
              : null
          }
          intro={[
            leadEvents && leadEvents.chosen.length > 0
              ? `Leads count ${leadEvents.chosen.length === 1 ? "1 Google Analytics key event" : `${leadEvents.chosen.length} Google Analytics key events`}, and ad leads count the platforms' lead forms and the Google Ads actions chosen.`
              : "No key events chosen yet, so leads from Google Analytics have no source. Choose them below.",
            callrail ? callRailLeadsWords(callrail) : null,
          ]
            .filter((x) => x !== null)
            .join(" ")}
        >
          {google ? (
            <Card
              className="flex flex-col gap-3"
              role="region"
              aria-labelledby="google-leads-title"
            >
              <h3 id="google-leads-title" className="font-display text-lg font-bold">
                Google Ads leads
              </h3>
              <p className="text-sm text-text-2">
                Ad leads count Meta&apos;s and LinkedIn&apos;s lead forms as they are. Google&apos;s
                lead actions are yours to choose, since Google lists secondary actions beside
                primary ones and a rule by category could count one lead twice.
                {editable
                  ? " Tick them under Count as a lead in the Google Ads tables below, then save."
                  : ""}
              </p>
              <p className="text-xs text-muted">
                {leadActions.length === 0
                  ? "No Google Ads lead actions chosen, so Google adds no ad leads."
                  : `${leadActions.length} Google Ads ${leadActions.length === 1 ? "action counts" : "actions count"} as ad leads.`}
              </p>
              {editable ? (
                <PurchaseActionsForm
                  kind="lead"
                  action={saveLeadActions.bind(null, ctx.workspace.slug, brand.id)}
                  chosen={leadActions.length > 0}
                />
              ) : null}
            </Card>
          ) : null}
          {leadEvents ? (
            <Card
              id="lead-events"
              className="flex scroll-mt-20 flex-col gap-3 lg:scroll-mt-4"
              role="region"
              aria-labelledby="lead-events-title"
            >
              <h3 id="lead-events-title" className="font-display text-lg font-bold">
                Lead events from Google Analytics
              </h3>
              <p className="text-sm text-text-2">
                Which Google Analytics key events count as a lead, such as a quote form or a call.
                Only these count toward leads and cost per lead, in every month.
              </p>
              {editable ? (
                <LeadEventsForm
                  action={saveLeadEvents.bind(null, ctx.workspace.slug, brand.id)}
                  seen={leadEvents.seen}
                  chosen={leadEvents.chosen}
                  locale={locale}
                />
              ) : leadEvents.chosen.length > 0 ? (
                <ul className="flex flex-col gap-1 font-mono text-sm">
                  {leadEvents.chosen.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">None chosen yet, so leads has no source.</p>
              )}
            </Card>
          ) : null}
          {callrail ? (
            <Card
              id="callrail-leads"
              // Clears the phone's sticky header when a link lands on it.
              className="flex scroll-mt-20 flex-col gap-3 lg:scroll-mt-4"
              role="region"
              aria-labelledby="callrail-leads-title"
            >
              <h3 id="callrail-leads-title" className="font-display text-lg font-bold">
                Leads from CallRail
              </h3>
              <p className="text-sm text-text-2">
                Which calls and form submissions CallRail tracks count as a lead. They&apos;re
                CallRail&apos;s leads, never added to Google Analytics&apos;: CallRail can send
                calls to Google Analytics as events, so a total of both could count one lead twice.
              </p>
              {editable ? (
                <CallRailLeadsForm
                  action={saveCallRailLeads.bind(null, ctx.workspace.slug, brand.id)}
                  chosen={callrail}
                />
              ) : (
                <p className="text-sm text-muted">
                  {callRailLeadsWords(callrail) ?? "None chosen yet, so CallRail adds no leads."}
                </p>
              )}
            </Card>
          ) : null}
        </BrandPart>
      ) : (
        <AddPart
          editable={editable}
          action={part("leads", true)}
          added={partChanged("leads", true)}
          label="Add leads"
          help="For a brand that also wins customers through form fills, calls or inquiries: leads and cost per lead join its Overview and reports."
        />
      )}
      <section aria-labelledby="ad-actions-title" className="flex flex-col gap-4">
        <h2 id="ad-actions-title" className="font-display text-xl font-bold">
          Ad platform conversion actions
        </h2>
        {breakdown.sources.length === 0 ? (
          <EmptyState
            title="No ad accounts in reports"
            action={
              <Button asChild variant="secondary">
                <Link href={`${base}/connections`}>Go to Connections</Link>
              </Button>
            }
          >
            Connect the brand&apos;s Google Ads, Meta, TikTok or LinkedIn account, and each
            conversion action it records shows here.
          </EmptyState>
        ) : (
          <>
            {breakdown.sources.map((source) => (
              <SourceCard
                key={source.connectionId}
                source={source}
                window={window}
                gone={gone}
                currency={breakdown.currency}
                locale={locale}
                picked={picked}
                leads={leads}
                choose={{ purchases: editable && sales, leads: editable && counting }}
              />
            ))}
            {editable && sales ? (
              <Card className="flex flex-col gap-3">
                <p className="text-sm text-text-2">
                  Save the ticked actions as this brand&apos;s purchases. Actions chosen before that
                  had no conversions this month stay chosen.
                </p>
                <PurchaseActionsForm
                  action={savePurchaseActions.bind(null, ctx.workspace.slug, brand.id)}
                  chosen={chosen.length > 0}
                />
              </Card>
            ) : null}
          </>
        )}
      </section>
      {editable ? null : (
        <p className="text-xs text-muted">Only owners and admins can change what a brand counts.</p>
      )}
    </>
  );
}

/** Which of an action's checkboxes show, for owners and admins: one per half the brand has. */
interface Choose {
  purchases: boolean;
  leads: boolean;
}

function SourceCard({
  source,
  window,
  gone,
  currency,
  locale,
  picked,
  leads,
  choose,
}: {
  source: ConversionSource;
  window: string;
  /** Why the month has no conversions, when data retention removed it. */
  gone: string | undefined;
  currency: string;
  locale: string | undefined;
  picked: ReadonlySet<string>;
  leads: ReadonlySet<string>;
  /** Which checkboxes show: purchases for a brand with online sales, leads for one with leads. */
  choose: Choose;
}) {
  const money = (v: string | number | null) =>
    v === null ? "No rate" : (formatValue(v, { unit: "currency", currency, locale }) ?? "–");
  const counted = source.actions.filter((l) => l.addable);
  const overlapping = source.actions.filter((l) => !l.addable);
  const purchases = byCategory(source).find((c) => c.category === "PURCHASE");
  const note = reconciliation(source, window, locale);
  const intro: Record<string, string> = {
    "meta-ads":
      "Meta's standard events, each counted once across the pixel, app and offline, in its own attribution setting.",
    "tiktok-ads":
      "TikTok's website purchases, from its pixel, and the event each ad group optimizes for, in TikTok's attribution setting.",
    "linkedin-ads":
      "LinkedIn's Insight Tag conversions, every kind summed, and Lead Gen Form leads, in each conversion's own attribution window.",
    choozle:
      "Each Choozle conversion pixel, split into post-click and post-view, as Choozle attributes them. Most of Choozle's are post-view.",
  };
  const others = OVERLAPPING[source.provider] ?? {
    title: `Other types ${providerName(source.provider)} reports`,
    label: `Other ${providerName(source.provider)} types`,
    why: "They overlap the counted ones, so they aren't added up.",
  };
  return (
    <Card
      className="flex flex-col gap-4"
      role="region"
      aria-label={`${providerName(source.provider)}: ${source.name}`}
    >
      <div className="flex flex-col gap-1">
        <h3 className="font-display text-lg font-bold">{providerName(source.provider)}</h3>
        <p className="text-[13px] break-words text-muted">{source.name}</p>
        <p className="text-sm text-text-2">
          {intro[source.provider] ??
            "Google's conversions total is every action the account marks as primary, added together and attributed fractionally. Each action is listed here, primary or not."}
        </p>
      </div>
      {counted.length === 0 ? (
        <p className="rounded-lg border border-border p-4 text-sm text-muted">
          {gone ? `${gone}.` : `No conversions recorded in ${window}.`}
        </p>
      ) : (
        <>
          <ul aria-label="By category" className="flex flex-wrap gap-2">
            {byCategory(source).map((c) => (
              <li key={c.category} className="rounded-lg border border-border px-3 py-1.5 text-sm">
                <span className="font-medium">{categoryLabel(c.category)}</span>{" "}
                <span className="tabular font-mono">{formatCount(c.conversions, locale)}</span>
                {c.value !== 0 ? <span className="text-muted"> · {money(c.value)}</span> : null}
              </li>
            ))}
          </ul>
          <ActionTable
            label={`${providerName(source.provider)} conversion actions`}
            source={source}
            lines={counted}
            money={money}
            locale={locale}
            picked={picked}
            leads={leads}
            choose={choose}
            footer={
              <tr className="border-t border-border font-medium">
                <th scope="row" className="py-2 pr-2 text-left">
                  Total
                  <span className="block text-xs font-normal text-muted">
                    of which {formatCount(purchases?.conversions ?? 0, locale)} purchases
                  </span>
                </th>
                <td className="tabular py-2 pl-2 text-right font-mono">
                  {formatCount(source.total.conversions, locale)}
                </td>
                <td />
                <td className="tabular py-2 pl-2 text-right font-mono">
                  {money(source.total.value)}
                </td>
              </tr>
            }
          />
        </>
      )}
      {note ? (
        note.flagged ? (
          <Alert tone="warning">{note.text}</Alert>
        ) : (
          <p className="text-xs text-muted">{note.text}</p>
        )
      ) : null}
      {overlapping.length > 0 ? (
        <details className="group rounded-lg border border-border">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium">
            {others.title} ({overlapping.length})
          </summary>
          <div className="flex flex-col gap-3 border-t border-border p-4">
            <p className="text-sm text-text-2">{others.why}</p>
            <ActionTable
              label={others.label}
              source={source}
              lines={overlapping}
              money={money}
              locale={locale}
              picked={picked}
              leads={leads}
              choose={choose}
            />
          </div>
        </details>
      ) : null}
    </Card>
  );
}

function ActionTable({
  label,
  source,
  lines,
  money,
  locale,
  picked,
  leads,
  choose,
  footer,
}: {
  label: string;
  source: ConversionSource;
  lines: readonly ConversionActionLine[];
  money: (v: string | null) => string;
  locale: string | undefined;
  picked: ReadonlySet<string>;
  /** Google's actions chosen as ad leads (ADR 0032). */
  leads: ReadonlySet<string>;
  choose: Choose;
  footer?: ReactNode;
}) {
  return (
    // Focusable so it can scroll sideways from the keyboard on a phone.
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={label}>
      <table className="w-full text-left text-[13px] sm:text-sm">
        <thead className="text-xs text-muted">
          <tr>
            <th scope="col" className="py-2 pr-2 font-medium">
              Action
            </th>
            <th scope="col" className="py-2 pl-2 text-right font-medium">
              Conversions
            </th>
            <th scope="col" className="py-2 pl-2 text-right font-medium">
              Share
            </th>
            <th scope="col" className="py-2 pl-2 text-right font-medium">
              Value
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const part = share(line, source);
            const label = actionLabel(source, line);
            const key = actionKey({ connectionId: source.connectionId, actionId: line.actionId });
            const chosen = choose.purchases && picked.has(key);
            const lead = choose.leads && leads.has(key);
            const google = source.provider === "google-ads";
            return (
              <tr key={line.actionId} className="border-t border-sunken">
                <th scope="row" className="py-2 pr-2 align-top font-normal">
                  {choose.purchases ? (
                    <>
                      <input type="hidden" form={PURCHASE_FORM_ID} name="shown" value={key} />
                      <label className="flex min-h-6 items-start gap-2.5">
                        <input
                          type="checkbox"
                          form={PURCHASE_FORM_ID}
                          name="action"
                          value={key}
                          defaultChecked={chosen}
                          className="mt-0.5 size-5 shrink-0 accent-(--action)"
                        />
                        <span className="block break-words">
                          <span className="sr-only">Count as a purchase: </span>
                          {label}
                        </span>
                      </label>
                    </>
                  ) : (
                    <span className="block break-words">{label}</span>
                  )}
                  {label !== line.actionId && source.provider === "meta-ads" ? (
                    <span className="block font-mono text-xs break-all text-muted">
                      {line.actionId}
                    </span>
                  ) : null}
                  {choose.leads && google ? (
                    <>
                      <input type="hidden" form={LEAD_FORM_ID} name="leadShown" value={key} />
                      <label className="mt-1.5 flex min-h-6 items-center gap-2.5 text-xs text-text-2">
                        <input
                          type="checkbox"
                          form={LEAD_FORM_ID}
                          name="lead"
                          value={key}
                          defaultChecked={lead}
                          className="size-5 shrink-0 accent-(--action)"
                        />
                        <span aria-hidden="true">Count as a lead</span>
                        <span className="sr-only">Count as a lead: {label}</span>
                      </label>
                    </>
                  ) : null}
                  <span className="mt-1 flex flex-wrap gap-1.5">
                    {isUncategorised(line.category) ? (
                      <Badge tone="warning">Uncategorized</Badge>
                    ) : (
                      <Badge>{categoryLabel(line.category)}</Badge>
                    )}
                    {chosen ? <Badge tone="success">Counts as a purchase</Badge> : null}
                    {lead ? <Badge tone="success">Counts as a lead</Badge> : null}
                  </span>
                </th>
                <td className="tabular py-2 align-top pl-2 text-right font-mono whitespace-nowrap">
                  {formatCount(line.conversions, locale)}
                </td>
                <td className="tabular py-2 align-top pl-2 text-right font-mono whitespace-nowrap text-text-2">
                  {part === null
                    ? "–"
                    : new Intl.NumberFormat(locale, {
                        style: "percent",
                        maximumFractionDigits: 1,
                      }).format(part)}
                </td>
                <td className="tabular py-2 align-top pl-2 text-right font-mono whitespace-nowrap">
                  {line.value !== null && Number(line.value) === 0 ? "–" : money(line.value)}
                </td>
              </tr>
            );
          })}
        </tbody>
        {footer ? <tfoot>{footer}</tfoot> : null}
      </table>
    </div>
  );
}
