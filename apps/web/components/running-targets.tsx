import { Badge } from "@backcast/ui";
import { formatSpan } from "../lib/goals.ts";
import type { RunningTargets } from "../lib/report-data.ts";
import {
  describeProgress,
  describeTarget,
  isBlendTarget,
  partsText,
  STATUS_LABELS,
} from "../lib/targets.ts";

/**
 * The targets of the engagements that ran in a period, each with its progress: the monthly
 * report's Targets card and a report's targets module. `empty` says why there are none. A blend's
 * target carries the blend mark and its parts (ADR 0042).
 */
export function RunningTargetsList({
  running,
  currency,
  locale,
  empty,
}: {
  running: RunningTargets;
  currency: string;
  locale?: string | undefined;
  empty: string;
}) {
  const { names } = running;
  if (running.engagements.length === 0) return <p className="text-sm text-text-2">{empty}</p>;
  return running.engagements.map(({ engagement, targets }) => (
    <section key={engagement.id} className="flex flex-col gap-2" aria-label={engagement.name}>
      <h3 className="text-sm font-semibold">
        {engagement.name}{" "}
        <span className="font-normal text-muted">
          {formatSpan(engagement.startsOn, engagement.endsOn, locale)}
        </span>
      </h3>
      <ul className="divide-y divide-sunken">
        {targets.map((t) => {
          const p = running.progress.get(t.id);
          const status = p?.kind === "measured" ? STATUS_LABELS[p.progress.status] : null;
          const parts = p ? partsText(p, currency, locale, names) : null;
          return (
            <li key={t.id} className="flex flex-col gap-1 py-2 text-sm">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-medium">
                  {describeTarget(t, currency, locale, names)}
                </span>
                {isBlendTarget(t.metricKey, p) ? <Badge>Blend</Badge> : null}
                {t.visibility === "internal" ? <Badge>Internal</Badge> : null}
              </span>
              {p ? (
                <span className="flex flex-wrap items-center gap-2 text-[13px] text-text-2">
                  {status ? <Badge tone={status.tone}>{status.label}</Badge> : null}
                  {describeProgress(p, t, currency, locale, names)}
                </span>
              ) : null}
              {parts ? <span className="text-[13px] text-text-2">Parts: {parts}</span> : null}
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
