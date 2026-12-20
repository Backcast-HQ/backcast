import { addDays, type TargetSummary, type TargetVersion } from "@backcast/goals";
import { Badge, Card, CardTitle } from "@backcast/ui";
import { removeTarget, shareTarget } from "../app/(app)/w/[slug]/b/[brandId]/targets/actions.ts";
import { formatSpan } from "../lib/goals.ts";
import type { MetricNames } from "../lib/report-view.ts";
import type { ProgressView } from "../lib/target-progress.ts";
import {
  describeProgress,
  describeTarget,
  partsText,
  STATUS_LABELS,
  TARGET_CHOICES,
  targetValue,
} from "../lib/targets.ts";
import { GoalActionForm } from "./goal-action-form.tsx";
import { TargetDraftPanel, TargetDraftGone, type TargetDraftProps } from "./target-draft.tsx";
import { TargetForm, type Option } from "./target-form.tsx";
import { TargetValueForm } from "./target-value-form.tsx";

/**
 * The targets on an engagement or an effort, with the value in force today and each one's history.
 * An internal target says so wherever it shows, and one on efforts across platforms shows each
 * platform's part (ADR 0042). Owners and admins add, change, share and delete.
 */
export function TargetsCard({
  slug,
  brandId,
  owner,
  targets,
  history,
  progress,
  editable,
  today,
  currency,
  locale,
  names,
  metrics = TARGET_CHOICES.metrics,
  effortMetrics,
  changes,
  draft,
  draftGone = false,
}: {
  slug: string;
  brandId: string;
  owner: { engagementId: string } | { effortId: string };
  targets: TargetSummary[];
  history: ReadonlyMap<string, TargetVersion[]>;
  /** How each target is doing today; a target missing from it shows no progress line. */
  progress?: ReadonlyMap<string, ProgressView>;
  editable: boolean;
  today: string;
  currency: string;
  locale?: string | undefined;
  /** Names of custom metrics and sheets' columns the targets read (`loadTargetNames`). */
  names?: MetricNames | undefined;
  /** The metrics a new target can pick (`targetMetricChoices`). */
  metrics?: Option[];
  /** The metrics a new target on efforts can pick (`effortMetricChoices`). */
  effortMetrics?: Option[];
  /** Each target's change log in words, oldest first (ADR 0042): who changed what it reads. */
  changes?: ReadonlyMap<string, { text: string; at: string; when: string }[]>;
  /** The person's open AI draft of a target here, to review and accept (ADR 0037). */
  draft?: TargetDraftProps;
  /** A draft named in the address that can't be opened here. */
  draftGone?: boolean;
}) {
  const fields = { slug, brandId };
  const choices = { ...TARGET_CHOICES, metrics, ...(effortMetrics ? { effortMetrics } : {}) };
  return (
    <Card id="targets" className="flex scroll-mt-20 flex-col gap-3 lg:scroll-mt-4">
      <CardTitle>Targets</CardTitle>
      {draftGone ? <TargetDraftGone /> : null}
      {draft && editable ? (
        <TargetDraftPanel
          slug={slug}
          brandId={brandId}
          owner={owner}
          today={today}
          choices={choices}
          draft={draft}
        />
      ) : null}
      {targets.length === 0 ? (
        <p className="text-sm text-text-2">No targets yet.</p>
      ) : (
        <ul aria-label="Targets" className="divide-y divide-sunken">
          {targets.map((t) => {
            const versions = history.get(t.id) ?? [];
            const titleId = `target-${t.id}-title`;
            const said = describeTarget(t, currency, locale, names);
            return (
              <li key={t.id} className="flex flex-col gap-2 py-3" aria-labelledby={titleId}>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span id={titleId} className="mr-1 text-sm font-medium">
                    {said}
                  </span>
                  {t.visibility === "internal" ? <Badge>Internal</Badge> : <Badge>Shared</Badge>}
                  {t.isPrimary ? <Badge>Primary</Badge> : null}
                  {t.reads === "efforts" ? <Badge>Its efforts only</Badge> : null}
                </div>
                <ProgressLine
                  view={progress?.get(t.id)}
                  target={t}
                  currency={currency}
                  locale={locale}
                  names={names}
                />
                <details className="text-[13px]">
                  <summary className="w-fit cursor-pointer py-0.5 text-action">
                    History<span className="sr-only">: {said}</span>
                  </summary>
                  <ol className="flex flex-col gap-1 pt-2 text-text-2">
                    {versions.map((v) => (
                      <li key={v.validFrom}>
                        {targetValue(t.metricKey, v.value, currency, locale, names)}:{" "}
                        {formatSpan(v.validFrom, v.validTo ? addDays(v.validTo, -1) : null, locale)}
                      </li>
                    ))}
                    {(changes?.get(t.id) ?? []).map((c) => (
                      <li key={`${c.at} ${c.text}`}>
                        <time dateTime={c.at}>{c.when}</time>: {c.text}
                      </li>
                    ))}
                  </ol>
                </details>
                {editable ? (
                  <details className="text-[13px]">
                    <summary className="w-fit cursor-pointer py-0.5 text-action">
                      Change<span className="sr-only">: {said}</span>
                    </summary>
                    <div className="flex flex-col gap-4 pt-3">
                      <TargetValueForm
                        slug={slug}
                        brandId={brandId}
                        targetId={t.id}
                        today={today}
                      />
                      {t.visibility === "internal" ? (
                        <GoalActionForm
                          action={shareTarget}
                          fields={{ ...fields, targetId: t.id, visibility: "shared" }}
                          submit="Share it"
                        >
                          <label className="flex items-start gap-2.5 text-sm">
                            <input
                              type="checkbox"
                              name="confirmShare"
                              value="yes"
                              required
                              className="mt-0.5 size-5 shrink-0 accent-(--action)"
                            />
                            <span>
                              Anyone you report to will see this target and its value in their
                              reports.
                            </span>
                          </label>
                        </GoalActionForm>
                      ) : (
                        <GoalActionForm
                          action={shareTarget}
                          fields={{ ...fields, targetId: t.id, visibility: "internal" }}
                          submit="Make internal"
                        />
                      )}
                      <GoalActionForm
                        action={removeTarget}
                        fields={{ ...fields, targetId: t.id }}
                        submit="Delete target"
                        variant="danger"
                      >
                        <label className="flex items-start gap-2.5 text-sm">
                          <input
                            type="checkbox"
                            name="sure"
                            value="yes"
                            required
                            className="mt-0.5 size-5 shrink-0 accent-(--action)"
                          />
                          <span>Delete it and its history. This can&apos;t be undone.</span>
                        </label>
                      </GoalActionForm>
                    </div>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {editable ? (
        <details className="border-t border-sunken pt-3">
          <summary className="cursor-pointer text-sm font-semibold">Add a target</summary>
          <div className="pt-3">
            <TargetForm
              slug={slug}
              brandId={brandId}
              owner={owner}
              today={today}
              choices={choices}
            />
          </div>
        </details>
      ) : null}
    </Card>
  );
}

/**
 * A target's status as a badge (icon and word), the numbers behind it, its parts, and a bar
 * for paced ones.
 */
function ProgressLine({
  view,
  target,
  currency,
  locale,
  names,
}: {
  view: ProgressView | undefined;
  target: TargetSummary;
  currency: string;
  locale?: string | undefined;
  names?: MetricNames | undefined;
}) {
  if (!view) return null;
  const text = describeProgress(view, target, currency, locale, names);
  if (view.kind === "unmeasured") return <p className="text-[13px] text-muted">{text}</p>;
  const status = STATUS_LABELS[view.progress.status];
  const share = view.progress.share;
  const parts = partsText(view, currency, locale, names);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-text-2">
        <Badge tone={status.tone}>{status.label}</Badge>
        <span>{text}</span>
      </p>
      {parts ? <p className="text-[13px] text-text-2">Parts: {parts}</p> : null}
      {share !== null ? (
        <div aria-hidden="true" className="relative h-1.5 w-full max-w-sm rounded-full bg-sunken">
          <div
            className="h-full rounded-full bg-(--chart-line)"
            style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }}
          />
          {view.progress.expected !== null && view.measured?.to !== view.span.to ? (
            <div
              className="absolute -top-0.5 h-2.5 w-0.5 bg-text"
              style={{ left: `${Math.min(100, view.progress.elapsed * 100)}%` }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
