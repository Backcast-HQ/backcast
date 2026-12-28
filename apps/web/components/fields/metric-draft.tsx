"use client";

import { Alert, Button, useToast } from "@backcast/ui";
import type { AiDraftFlag } from "@backcast/core/ai-drafts";
import { useState, useTransition } from "react";
import { flagRuns, flagWords } from "../../lib/assistant/chat.ts";
import { MetricBuilder, type BuilderChoices, type BuiltMetric } from "./metric-builder.tsx";
import type {
  MetricActionResult,
  MetricPreview,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/metric-actions.ts";
import type { ActionResult } from "../../lib/action-result.ts";

/** What the panel shows of the person's open draft. */
export interface MetricDraftProps {
  id: string;
  metric: BuiltMetric & { unit: NonNullable<BuiltMetric["unit"]> };
  summary: string;
  by: string;
  flags: readonly AiDraftFlag[];
}

/**
 * An AI draft of a custom metric (ADR 0037), opened from the assistant's card: who drafted it, its
 * name and summary with any numbers the check flagged, and **Review and accept**, which opens the
 * builder filled in, or **Discard**. Nothing is saved until the person accepts it.
 */
export function MetricDraftPanel({
  draft,
  choices,
  accept,
  preview,
  discard,
}: {
  draft: MetricDraftProps;
  choices: BuilderChoices;
  accept: (metric: {
    key: string;
    label: string;
    direction: "up" | "down" | "neutral";
    unit: NonNullable<BuiltMetric["unit"]>;
    definition: BuiltMetric["definition"];
  }) => Promise<MetricActionResult>;
  preview: (key: string, definition: BuiltMetric["definition"]) => Promise<MetricPreview>;
  discard: () => Promise<ActionResult>;
}) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [pending, startTransition] = useTransition();
  if (gone) return null;
  const summaryFlags = draft.flags
    .filter((f) => f.field === "summary")
    .map((f) => ({ start: f.start, end: f.end, ...(f.reason ? { reason: f.reason } : {}) }));
  const labelFlags = draft.flags.filter((f) => f.field === "label");
  return (
    <section
      aria-labelledby="metric-draft-title"
      className="flex flex-col gap-3 rounded-xl border border-warning-border bg-surface px-4 py-4 sm:px-5"
    >
      <p className="text-xs font-semibold text-warning-text">{draft.by}</p>
      <h3 id="metric-draft-title" className="text-base font-bold">
        {draft.metric.label}
      </h3>
      <p className="text-sm whitespace-pre-wrap">
        {flagRuns(draft.summary, summaryFlags).map((run, i) =>
          run.flagged ? (
            <mark
              key={i}
              className="rounded-sm bg-warning-bg px-0.5 text-warning-text underline decoration-warning decoration-dotted underline-offset-2"
            >
              {run.text}
              <span className="sr-only"> {flagWords(run.reason)}</span>
            </mark>
          ) : (
            <span key={i}>{run.text}</span>
          ),
        )}
      </p>
      {draft.flags.length > 0 ? (
        <p className="text-xs text-warning-text">
          {draft.flags.length === 1
            ? "1 number couldn't be checked against the data."
            : `${draft.flags.length} numbers couldn't be checked against the data.`}{" "}
          Check before you accept.
        </p>
      ) : null}
      <p className="text-xs text-text-2">
        Drafts change nothing until you accept them. Change anything first in the builder.
      </p>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button
          variant="secondary"
          pending={pending}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const result = await discard().catch(() => ({ error: "It wasn't discarded." }));
              if (result.error) {
                setError(result.error);
                return;
              }
              toast("Draft discarded.");
              setGone(true);
            })
          }
        >
          {pending ? "Discarding…" : "Discard"}
        </Button>
        <MetricBuilder
          metric={null}
          draft={{ metric: draft.metric, labelFlags: labelFlags.map((f) => f.text) }}
          choices={choices}
          save={accept}
          preview={preview}
          trigger={{ label: "Review and accept", variant: "primary" }}
        />
      </div>
    </section>
  );
}

/** Where a draft named in the address can't be opened. */
export function MetricDraftGone() {
  return (
    <Alert tone="info">
      That draft is gone: it was accepted, discarded or expired, or it isn&apos;t yours.
    </Alert>
  );
}
