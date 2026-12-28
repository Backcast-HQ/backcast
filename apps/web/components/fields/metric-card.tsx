"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  cn,
  Confirm,
  formatValue,
  useSwapFocus,
  useToast,
} from "@backcast/ui";
import { useState, useTransition, type ReactNode } from "react";
import {
  archiveMetric,
  removeMetric,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/metric-actions.ts";
import type { MetricView } from "../../lib/metric-builder-data.ts";
import { UNIT_LABELS } from "../../lib/metric-builder.ts";

const DIRECTION_LABELS = { up: "Up is good", down: "Down is good", neutral: "Neither" } as const;

/**
 * One custom metric (ADR 0044, Decision 9): its value over the last 30 days, formatted as a
 * connector's metric is, the one source it reads, its steps in words, who made and last changed
 * it, and its change log. Owners and admins edit it, archive it (it leaves the pickers and keeps
 * answering what reads it) or bring it back, and delete it, confirmed inline, once nothing reads it.
 */
export function MetricCard({
  metric,
  currency,
  locale,
  window,
  editable,
  target,
  actions,
}: {
  metric: MetricView;
  currency: string;
  locale: string | undefined;
  window: string;
  editable: boolean;
  target: { slug: string; brandId: string };
  /** More of an owner's or admin's buttons, such as Edit. */
  actions?: ReactNode;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const confirm = useSwapFocus(confirming);
  const toast = useToast();
  const setArchived = (archived: boolean) => {
    setError(null);
    startTransition(async () => {
      const result = await archiveMetric(target.slug, target.brandId, metric.id, archived);
      if (result.error) setError(result.error);
      else toast(archived ? `${metric.label} is archived.` : `${metric.label} is back.`);
    });
  };
  const remove = () => {
    setError(null);
    startTransition(async () => {
      const result = await removeMetric(target.slug, target.brandId, metric.id);
      if (result.error) setError(result.error);
      else toast(`${metric.label} is deleted.`);
    });
  };
  const headingId = `metric-${metric.key}`;
  const value = formatValue(metric.value, { unit: metric.unit, currency, locale }) ?? "No data";
  return (
    <Card
      aria-labelledby={headingId}
      className={cn("flex flex-col gap-4 p-4 sm:p-5", metric.archived && "bg-sunken")}
      role="region"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={headingId} className="font-display text-base font-semibold">
              {metric.label}
            </h3>
            <Badge>
              <span className="sr-only">Reads </span>
              {metric.sourceName}
            </Badge>
            {metric.archived ? <Badge>Archived</Badge> : null}
          </div>
          <code className="text-xs break-all text-muted">{metric.queryKey}</code>
        </div>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            {metric.archived ? null : actions}
            <Button
              variant="secondary"
              size="sm"
              pending={pending}
              onClick={() => setArchived(!metric.archived)}
            >
              {metric.archived ? "Restore" : "Archive"}
            </Button>
          </div>
        ) : null}
      </div>

      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}

      <div className="flex flex-col gap-1">
        <p
          className={cn(
            "font-display text-2xl font-semibold tabular",
            metric.value === null && "text-muted",
          )}
        >
          {value}
        </p>
        <p className="text-xs text-muted">
          {window} · {UNIT_LABELS[metric.unit]} · {DIRECTION_LABELS[metric.direction]}
        </p>
      </div>
      {metric.note ? <Alert tone="warning">{metric.note}</Alert> : null}

      <p className="text-sm break-words text-text-2">
        <span className="sr-only">Made of: </span>
        {metric.text}
      </p>

      <dl className="flex flex-col gap-1 text-xs text-muted sm:flex-row sm:flex-wrap sm:gap-x-6">
        <div className="flex gap-1">
          <dt>Made:</dt>
          <dd>
            <time dateTime={metric.madeAt}>{metric.madeAtText}</time>
            {metric.madeBy ? ` by ${metric.madeBy}` : ""}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Last changed:</dt>
          <dd>
            <time dateTime={metric.changedAt}>{metric.changedAtText}</time>
            {metric.changedBy ? ` by ${metric.changedBy}` : ""}
          </dd>
        </div>
      </dl>

      <details className="text-sm">
        <summary className="flex min-h-10 cursor-pointer items-center font-medium text-action">
          Change log ({metric.changes.length})
        </summary>
        <p className="mt-1 text-xs text-muted">
          A custom metric applies its steps now to every date, earlier ones included.
        </p>
        <ol className="mt-2 flex flex-col gap-3">
          {metric.changes.map((c) => (
            <li key={c.id} className="flex flex-col gap-0.5 border-l-2 border-border pl-3">
              <span className="text-xs text-muted">
                <time dateTime={c.at}>{c.atText}</time>
                {c.by ? ` · ${c.by}` : ""}
              </span>
              {c.lines.map((line) => (
                <span key={line} className="break-words text-text-2">
                  {line}
                </span>
              ))}
            </li>
          ))}
        </ol>
      </details>

      {editable ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {metric.readers.length > 0 ? (
            <p className="text-xs text-muted">
              It can&apos;t be deleted while {listText(metric.readers)}{" "}
              {metric.readers.length === 1 ? "reads" : "read"} it; archive it instead.
            </p>
          ) : confirming ? (
            <Confirm
              ref={confirm.panel}
              question={`Delete ${metric.label} and its change log? Nothing reads it.`}
            >
              <Button variant="danger" size="sm" pending={pending} onClick={remove}>
                Delete
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                Keep it
              </Button>
            </Confirm>
          ) : (
            <Button
              ref={confirm.opener}
              variant="ghost"
              size="sm"
              onClick={() => setConfirming(true)}
            >
              Delete metric
            </Button>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/** "A", "A and B", "A, B and C". */
function listText(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
