"use client";

import type { AiDraftFlag } from "@backcast/core/ai-drafts";
import type { FieldOutput, FieldRule } from "@backcast/core/fields";
import { Alert, Button, useToast } from "@backcast/ui";
import { usePathname, useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type {
  FieldActionResult,
  FieldDraft,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/actions.ts";
import { flagRuns, flagWords } from "../../lib/assistant/chat.ts";
import { outputText, ruleText, type FieldView } from "../../lib/fields.ts";
import { FieldEditor, type EditorContext, type FieldStart } from "./field-editor.tsx";
import type { ActionResult } from "../../lib/action-result.ts";

/** What the panel shows of the person's open field draft. */
export interface FieldDraftProps {
  id: string;
  /** "AI draft by <model>". */
  by: string;
  summary: string;
  flags: readonly AiDraftFlag[];
  /** The field as drafted. */
  values: FieldStart;
  /** The drafted name and values the check flagged numbers in. */
  flagged: readonly string[];
  /** For a change: the field as it stands, and whether it changed since the draft was made. */
  change?: { field: FieldView; stale: boolean };
}

/**
 * An AI draft of a field (ADR 0037), opened from the assistant's card: who drafted it, its summary
 * with any numbers the check flagged, for a change the rules before and after, and **Review and
 * accept**, which opens the field editor filled in, with its live preview, saving with **Accept**,
 * or **Discard**. Nothing is saved until the person accepts it. A change to a field that changed
 * since the draft was made can only be discarded: accepting it would overwrite that change.
 */
export function FieldDraftPanel({
  draft,
  context,
  accept,
  discard,
}: {
  draft: FieldDraftProps;
  context: EditorContext;
  accept: (field: FieldDraft) => Promise<FieldActionResult>;
  discard: () => Promise<ActionResult>;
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
  const labels = new Map([
    ...context.dimensions.labels,
    ...context.fields.map((f) => [f.key, f.label] as const),
  ]);
  const { change, values } = draft;
  const title = change ? `Change to ${change.field.label}` : `New field: ${values.label}`;
  return (
    <section
      id="field-draft"
      aria-labelledby="field-draft-title"
      className="flex scroll-mt-20 flex-col gap-3 rounded-xl border border-warning-border bg-surface px-4 py-4 sm:px-5 lg:scroll-mt-4"
    >
      <p className="text-xs font-semibold text-warning-text">{draft.by}</p>
      <h2 id="field-draft-title" className="text-base font-bold break-words">
        {title}
      </h2>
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
      {change ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <RuleList
            title="Rules now"
            label={change.field.label}
            rules={change.field.rules}
            fallback={change.field.fallback}
            labels={labels}
          />
          <RuleList
            title="As drafted"
            label={values.label}
            rules={values.rules}
            fallback={values.fallback}
            labels={labels}
          />
        </div>
      ) : (
        <RuleList
          title="Rules"
          label={values.label}
          rules={values.rules}
          fallback={values.fallback}
          labels={labels}
        />
      )}
      {change?.stale ? (
        <Alert tone="warning">
          This field changed since the draft was made, so accepting it would overwrite that change.
          Discard the draft and ask for a new one, or make the change by hand.
        </Alert>
      ) : change?.field.source === "template" ? (
        <p className="text-xs text-text-2">
          This field comes from the workspace. Accepting makes a copy for this brand only; the other
          brands keep the workspace&apos;s.
        </p>
      ) : null}
      <p className="text-xs text-text-2">
        Drafts change nothing until you accept them. Change anything first in the editor.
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
              close();
            })
          }
        >
          {pending ? "Discarding…" : "Discard draft"}
        </Button>
        {change?.stale ? null : (
          <FieldEditor
            field={change?.field ?? null}
            draft={{ values, flagged: draft.flagged }}
            context={context}
            save={async (field) => {
              const result = await accept(field);
              if (!result.error) {
                toast(
                  change
                    ? `${field.label} accepted and saved.`
                    : `${field.label} accepted and added.`,
                );
                close();
              }
              return result;
            }}
            trigger={{ label: "Review and accept", variant: "primary" }}
          />
        )}
      </div>
    </section>
  );
}

/** A field's rules in words, as the field's card lists them. */
function RuleList({
  title,
  label,
  rules,
  fallback,
  labels,
}: {
  title: string;
  label: string;
  rules: readonly FieldRule[];
  fallback: FieldOutput | null;
  labels: ReadonlyMap<string, string>;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-sunken px-3 py-3 text-sm">
      <h3 className="text-xs font-semibold text-text-2">
        {title}: {label}
      </h3>
      <ol className="flex list-decimal flex-col gap-1.5 pl-5 break-words text-text-2">
        {rules.map((rule, i) => (
          <li key={i}>
            {ruleText(rule, labels)} → {outputText(rule.then, labels)}
          </li>
        ))}
      </ol>
      <p className="break-words text-text-2">Otherwise: {outputText(fallback, labels)}</p>
    </div>
  );
}
