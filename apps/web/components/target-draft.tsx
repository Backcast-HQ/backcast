"use client";

import { Alert, Button, useToast } from "@backcast/ui";
import type { AiDraftFlag } from "@backcast/core/ai-drafts";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { discardDraftAction } from "../app/(app)/w/[slug]/b/[brandId]/fields/draft-actions.ts";
import { flagRuns, flagWords } from "../lib/assistant/chat.ts";
import { TargetForm, type Option } from "./target-form.tsx";

/** What the panel shows of the person's open draft. */
export interface TargetDraftProps {
  id: string;
  /** "AI draft by <model>". */
  by: string;
  /** The target in words, as drafted: "Reach $25,000 revenue from Shopify each month". */
  title: string;
  summary: string;
  flags: readonly AiDraftFlag[];
  /** The target form's fields as drafted. */
  values: Record<string, string>;
  /** What the metric did over its last complete period, beside the proposed value. */
  lastPeriod: string;
}

/**
 * An AI draft of a target (ADR 0037), opened from the assistant's card: who drafted it, the target
 * and the summary with any numbers the check flagged, what the metric did over its last complete
 * period, and the target form filled in, saving with **Accept**, or **Discard**. Nothing is saved
 * until the person accepts it. A draft says whether it's internal or shared; a shared one needs
 * the form's box ticked, as any shared target does (ADR 0011).
 */
export function TargetDraftPanel({
  slug,
  brandId,
  owner,
  today,
  choices,
  draft,
}: {
  slug: string;
  brandId: string;
  owner: { engagementId: string } | { effortId: string };
  today: string;
  choices: { metrics: Option[]; rules: Option[]; periods: Option[]; effortMetrics?: Option[] };
  draft: TargetDraftProps;
}) {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const [error, setError] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [pending, startTransition] = useTransition();
  if (gone) return null;
  const close = () => {
    setGone(true);
    // The address no longer names an open draft.
    router.replace(pathname, { scroll: false });
  };
  const summaryFlags = draft.flags
    .filter((f) => f.field === "summary")
    .map((f) => ({ start: f.start, end: f.end, ...(f.reason ? { reason: f.reason } : {}) }));
  const shared = draft.values.visibility === "shared";
  return (
    <section
      aria-labelledby="target-draft-title"
      className="flex flex-col gap-3 rounded-xl border border-warning-border bg-surface px-4 py-4 sm:px-5"
    >
      <p className="text-xs font-semibold text-warning-text">{draft.by}</p>
      <h3 id="target-draft-title" className="text-base font-bold break-words">
        {draft.title}
      </h3>
      <p className="text-sm break-words whitespace-pre-wrap">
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
      <p className="text-sm text-text-2">{draft.lastPeriod}</p>
      <p className="text-xs text-text-2">
        {shared
          ? "Drafted as shared: it would show in reports for anyone you report to. Tick the box below to confirm, or make it internal."
          : "Drafted as internal: your team only."}{" "}
        Drafts change nothing until you accept them. Change anything first.
      </p>
      <TargetForm
        slug={slug}
        brandId={brandId}
        owner={owner}
        today={today}
        choices={choices}
        draft={{ id: draft.id, values: draft.values }}
        onDone={close}
      />
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <div>
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const result = await discardDraftAction(slug, brandId, draft.id).catch(() => ({
                error: "It wasn't discarded.",
              }));
              if (result.error) {
                setError(result.error);
                return;
              }
              toast("Draft discarded.");
              close();
            })
          }
        >
          {pending ? "Discarding…" : "Discard draft"}
        </Button>
      </div>
    </section>
  );
}

/** Where a draft named in the address can't be opened. */
export function TargetDraftGone() {
  return (
    <Alert tone="info">
      That draft is gone: it was accepted, discarded or expired, or it isn&apos;t yours.
    </Alert>
  );
}
