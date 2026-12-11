import { getBrand, listReports } from "@backcast/db";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "../../../../../../../components/app-shell.tsx";
import { EmptyState } from "../../../../../../../components/empty-state.tsx";
import { ShareLinkCard } from "../../../../../../../components/share-link-card.tsx";
import { appNow } from "../../../../../../../lib/clock.ts";
import { pickLocale } from "../../../../../../../lib/locale.ts";
import { canManageAllShareLinks } from "../../../../../../../lib/share-link-forms.ts";
import { loadShareLinks } from "../../../../../../../lib/share-links.ts";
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
  const { slug, brandId } = await params;
  if (!UUID.test(brandId)) notFound();
  const ctx = await requireWorkspace(slug);
  const locale = pickLocale((await headers()).get("accept-language"));
  const now = appNow();
  const data = await inWorkspace(ctx, async (tx, role) => {
    const brand = await getBrand(tx, brandId);
    if (!brand) return null;
    const who = { workspaceId: ctx.workspace.id, userId: ctx.user.id, role };
    const reports = await listReports(tx, brandId);
    return {
      brand,
      role,
      links: await loadShareLinks(tx, who, brandId, now),
      reportNames: new Map(reports.map((r) => [r.id, r.name] as const)),
    };
  });
  if (!data) notFound();
  const { brand, role, links, reportNames } = data;
  const base = workspacePath(ctx.workspace.slug, `/b/${brand.id}`);

  return (
    <>
      <PageHeader eyebrow={brand.name} title="Sharing" />
      <p className="max-w-[65ch] text-sm text-text-2">
        A share link opens a read-only view of this brand for anyone you send it to, with no
        sign-in. It shows shared targets only, never internal ones. Make one with{" "}
        <strong className="font-semibold text-text">Share</strong> on the{" "}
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
                <ShareLinkCard
                  link={l}
                  reportName={
                    l.view?.kind === "saved_report" ? reportNames.get(l.view.reportId) : undefined
                  }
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
