import { getBrand } from "@backcast/db";
import { Badge, Card } from "@backcast/ui";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { CopyShareLink } from "../../../../../../../components/share-link-copy.tsx";
import { RevokeShareLink } from "../../../../../../../components/share-link-revoke.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { formatDays } from "../../../../../../../lib/overview.ts";
import {
  canManageAllShareLinks,
  shareLinksEnabled,
} from "../../../../../../../lib/share-link-forms.ts";
import {
  describeView,
  lastDay,
  loadShareLinks,
  type ShareLinkRow,
} from "../../../../../../../lib/share-links.ts";
import { workspacePath } from "../../../../../../../lib/workspace-hosts.ts";
import { inWorkspace, requireWorkspace } from "../../../../../../../lib/workspace.ts";

export const metadata: Metadata = { title: "Sharing" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A brand's read-only share links (ADR 0020): what each shows, whether it still works, who made it
 * and how often it's been opened. Owners and admins see every link; a member sees their own. Links
 * are made with Share on the Report and Overview tabs.
 */
export default async function SharingPage({ params }: PageProps<"/w/[slug]/b/[brandId]/sharing">) {
  if (!shareLinksEnabled()) notFound();
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const now = appNow();
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const who = { workspaceId: ctx.workspace.id, userId: ctx.user.id, role };
    return { brand, role, links: await loadShareLinks(tx, who, brandId, now) };
  });
  if (!data) notFound();
  const { brand, role, links } = data;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);

  return (
    <>
      <PageHeader eyebrow={brand.name} title="Sharing" />
      <p className="max-w-[65ch] text-sm text-text-2">
        A share link opens a read-only view of this brand for anyone you send it to, with no
        sign-in. It shows shared targets only, never internal ones. Make one with{" "}
        <strong className="font-semibold text-text">Share</strong> on the{" "}
        <Link href={`${base}/report`} className="text-action underline underline-offset-2">
          Report
        </Link>{" "}
        or{" "}
        <Link href={base} className="text-action underline underline-offset-2">
          Overview
        </Link>
        .
      </p>
      <p className="text-sm text-text-2">
        {canManageAllShareLinks(role)
          ? "You see every link to this brand, and can copy or revoke any of them."
          : "You see the links you made. Owners and admins see everyone's."}
      </p>
      <section aria-labelledby="links-heading" className="flex flex-col gap-3">
        <h2 id="links-heading" className="text-base font-semibold">
          Links
        </h2>
        {links.length === 0 ? (
          <EmptyState title="No links yet">
            Each link shows here with what it shows, when it stops and how often it&apos;s been
            opened.
          </EmptyState>
        ) : (
          <ul aria-label="Share links" className="flex flex-col gap-3">
            {links.map((l) => (
              <li key={l.linkId}>
                <LinkCard
                  link={l}
                  slug={ctx.workspace.slug}
                  brandId={brand.id}
                  timeZone={brand.reportingTimeZone}
                  locale={locale}
                />
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted">
          Dates are in the brand&apos;s time zone, {brand.reportingTimeZone.replaceAll("_", " ")}.
        </p>
      </section>
    </>
  );
}

const STATES = {
  live: { tone: "success", label: "Live" },
  expired: { tone: "neutral", label: "Expired" },
  revoked: { tone: "neutral", label: "Revoked" },
} as const;

function LinkCard({
  link,
  slug,
  brandId,
  timeZone,
  locale,
}: {
  link: ShareLinkRow;
  slug: string;
  brandId: string;
  timeZone: string;
  locale: string | undefined;
}) {
  const id = `link-${link.linkId}`;
  const name = link.label ?? "Untitled link";
  const day = (at: Date) => {
    const d = new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
    return formatDays(d, d, locale);
  };
  const facts: [string, string][] = [
    ["Shows", describeView(link.view, locale)],
    ["Made", `${day(link.createdAt)}${link.madeBy ? ` by ${link.madeBy}` : ""}`],
    [
      "Works through",
      link.expiresAt
        ? formatDays(lastDay(link.expiresAt, timeZone), lastDay(link.expiresAt, timeZone), locale)
        : "No end date",
    ],
    [
      "Opened",
      link.viewCount && link.lastViewedAt
        ? `${link.viewCount} ${link.viewCount === 1 ? "time" : "times"}, last ${day(link.lastViewedAt)}`
        : "Not yet",
    ],
  ];
  if (link.revokedAt) facts.push(["Revoked", day(link.revokedAt)]);
  const state = STATES[link.state];
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <h3 id={`${id}-name`} tabIndex={-1} className="min-w-0 text-base font-semibold break-words">
          {name}
        </h3>
        <Badge tone={state.tone}>{state.label}</Badge>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr_auto_1fr]">
        {facts.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="text-muted">{term}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {/* The same element whatever the state, so a revoke's announcement survives the refresh. */}
      <div
        className={
          link.state === "live" ? "flex flex-col gap-2 border-t border-sunken pt-3" : "contents"
        }
      >
        {link.state === "live" ? (
          <CopyShareLink slug={slug} brandId={brandId} linkId={link.linkId} label={name} />
        ) : null}
        <RevokeShareLink
          slug={slug}
          brandId={brandId}
          linkId={link.linkId}
          label={name}
          live={link.state === "live"}
          headingId={`${id}-name`}
        />
      </div>
    </Card>
  );
}
