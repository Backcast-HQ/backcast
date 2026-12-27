import { Badge, Card } from "@backcast/ui";
import { formatDays } from "../lib/overview.ts";
import { describeView, lastDay, type ShareLinkRow } from "../lib/share-links.ts";
import { CopyShareLink } from "./share-link-copy.tsx";
import { RevokeShareLink } from "./share-link-revoke.tsx";

const STATES = {
  live: { tone: "success", label: "Live" },
  expired: { tone: "neutral", label: "Expired" },
  revoked: { tone: "neutral", label: "Revoked" },
} as const;

/**
 * One share link as the team sees it (ADR 0020): its label and state, what it shows, who made it,
 * when it stops and how often it's been opened, with Copy link while it's live and Revoke.
 */
export function ShareLinkCard({
  link,
  slug,
  brandId,
  timeZone,
  locale,
  reportName,
}: {
  link: ShareLinkRow;
  slug: string;
  brandId: string;
  timeZone: string;
  locale: string | undefined;
  /** A saved report's name, for what its links show. */
  reportName?: string | undefined;
}) {
  const id = `link-${link.linkId}`;
  const name = link.label ?? "Untitled link";
  const day = (at: Date) => {
    const d = new Intl.DateTimeFormat("en-CA", { timeZone }).format(at);
    return formatDays(d, d, locale);
  };
  const maker = link.plugin ? `the plugin ${link.plugin}` : link.madeBy;
  const facts: [string, string][] = [
    ["Shows", describeView(link.view, locale, reportName)],
    ["Made", `${day(link.createdAt)}${maker ? ` by ${maker}` : ""}`],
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
        {link.state === "live" && !link.revocable ? (
          <p className="text-xs text-muted">An owner or admin can revoke it.</p>
        ) : null}
        <RevokeShareLink
          slug={slug}
          brandId={brandId}
          linkId={link.linkId}
          label={name}
          live={link.state === "live" && link.revocable}
          headingId={`${id}-name`}
        />
      </div>
    </Card>
  );
}
