"use client";

import type { FieldOutput, FieldRule } from "@backcast/core/fields";
import { Alert, Button, Field, Icon, Input } from "@backcast/ui";
import { useMemo, useRef, useState, useTransition } from "react";
import type {
  FieldActionResult,
  FieldDraft,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/actions.ts";
import {
  cleanDraft,
  draftProblems,
  emptyRule,
  keyFromLabel,
  type FieldView,
  type PreviewCampaign,
} from "../../lib/fields.ts";
import { FieldPreview, type DimensionPreviews } from "./field-preview.tsx";
import { RuleEditor } from "./rule-editor.tsx";

export interface EditorContext {
  /** Every field the brand has, this one included when editing. */
  fields: readonly FieldView[];
  campaigns: readonly PreviewCampaign[];
  currency: string;
  locale: string | undefined;
  /** The preview's days, in words. */
  window: string;
  suggestions: Partial<Record<string, readonly string[]>>;
  /**
   * With lookup tables on (ADR 0043): the dimensions a rule can read, by label, and their values
   * for the preview. Absent, rules read campaigns and other fields only.
   */
  dimensions?: DimensionPreviews;
}

/**
 * Adds or edits a field in a modal dialog: label and key, the rules, the fallback, and beside them
 * what the field resolves to over the last 30 days, recomputed on every change from the same
 * evaluator the reports use. A problem shows under the control it's about, and Save waits until
 * there are none, so a broken pattern never reaches the server.
 */
export function FieldEditor({
  field,
  context,
  save,
  trigger,
}: {
  /** Null to add a field. */
  field: FieldView | null;
  context: EditorContext;
  save: (draft: FieldDraft) => Promise<FieldActionResult>;
  trigger: { label: string; variant: "primary" | "secondary" | "ghost" };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [label, setLabel] = useState(field?.label ?? "");
  const [key, setKey] = useState(field?.key ?? "");
  const [keyEdited, setKeyEdited] = useState(field !== null);
  const [rules, setRules] = useState<FieldRule[]>(field ? [...field.rules] : [emptyRule()]);
  const [fallback, setFallback] = useState<FieldOutput | null>(field?.fallback ?? null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [pending, startTransition] = useTransition();

  const others = useMemo(
    () => new Map(context.fields.filter((f) => f.key !== key).map((f) => [f.key, f] as const)),
    [context.fields, key],
  );
  const draft = cleanDraft({ label: label.trim(), rules, fallback });
  const problems = draftProblems(key, draft, others);
  // Until Save is tried, only what's typed wrong shows, not what's still empty.
  const shown = touched
    ? problems
    : new Map(
        [...problems].filter(
          ([path, text]) => path !== "label" && path !== "key" && text !== "can't be empty",
        ),
      );
  const titleId = `field-editor-${field?.key ?? "new"}`;
  // A problem with a list as a whole (too many rules, or conditions in one) has no control of
  // its own to sit under, so the footer says it.
  // A group's own list has a problem shown in the group, so only a rule's list reaches here.
  const listProblem = [...problems].find(([path]) => /^rules(\.\d+\.when)?$/.test(path));
  const listText = listProblem
    ? listProblem[0] === "rules"
      ? `Rules: ${listProblem[1]}`
      : `Rule ${Number(listProblem[0].split(".")[1]) + 1}, conditions: ${listProblem[1]}`
    : null;

  const open = () => {
    setLabel(field?.label ?? "");
    setKey(field?.key ?? "");
    setKeyEdited(field !== null);
    setRules(field ? [...field.rules] : [emptyRule()]);
    setFallback(field?.fallback ?? null);
    setError(null);
    setTouched(false);
    dialog.current?.showModal();
  };
  const submit = () => {
    setTouched(true);
    setError(null);
    if (problems.size > 0) return;
    startTransition(async () => {
      const result = await save({ key, ...draft });
      if (result.error) setError(result.error);
      else dialog.current?.close();
    });
  };

  return (
    <>
      <Button variant={trigger.variant} onClick={open} aria-haspopup="dialog">
        {trigger.label}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        className="m-0 h-dvh max-h-dvh w-full max-w-none bg-surface p-0 text-left text-text backdrop:bg-black/40 sm:m-auto sm:h-auto sm:max-h-[90dvh] sm:w-[min(1100px,94vw)] sm:rounded-xl sm:border sm:border-border"
      >
        <form
          className="flex h-full flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
            <h2 id={titleId} className="font-display text-lg font-semibold">
              {field ? `Edit ${field.label}` : "New field"}
            </h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => dialog.current?.close()}
              className="flex size-11 items-center justify-center rounded-md hover:bg-ghost-hover"
            >
              <Icon name="close" size={20} />
            </button>
          </header>
          <div className="grid min-h-0 flex-1 gap-6 overflow-y-auto px-4 py-4 sm:px-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <div className="flex min-w-0 flex-col gap-4">
              {field?.source === "template" ? (
                <Alert tone="warning">
                  This field comes from the workspace. Saving makes a copy for this brand only; the
                  other brands keep the workspace&apos;s.
                </Alert>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id={`${titleId}-label`} label="Name" error={shown.get("label")}>
                  <Input
                    id={`${titleId}-label`}
                    value={label}
                    aria-invalid={shown.has("label") || undefined}
                    aria-describedby={shown.has("label") ? `${titleId}-label-error` : undefined}
                    onChange={(e) => {
                      setLabel(e.target.value);
                      if (!keyEdited) setKey(keyFromLabel(e.target.value));
                    }}
                  />
                </Field>
                <Field
                  id={`${titleId}-key`}
                  label="Key"
                  help={
                    field ? "Set when the field was added." : "What the API and exports call it."
                  }
                  error={shown.get("key")}
                >
                  <Input
                    id={`${titleId}-key`}
                    className="font-mono"
                    value={key}
                    readOnly={field !== null}
                    spellCheck={false}
                    autoCapitalize="none"
                    aria-invalid={shown.has("key") || undefined}
                    aria-describedby={
                      shown.has("key") ? `${titleId}-key-error` : `${titleId}-key-help`
                    }
                    onChange={(e) => {
                      setKeyEdited(true);
                      setKey(e.target.value);
                    }}
                  />
                </Field>
              </div>
              <p className="text-sm text-text-2">
                Rules run in order and the first that matches gives the value. Text is matched
                ignoring case.
              </p>
              <RuleEditor
                rules={rules}
                fallback={fallback}
                onChange={(next) => {
                  setRules(next.rules);
                  setFallback(next.fallback);
                }}
                customFields={[...others.values()].map((f) => ({ key: f.key, label: f.label }))}
                dimensions={
                  context.dimensions
                    ? [...context.dimensions.labels].map(([k, l]) => ({ key: k, label: l }))
                    : []
                }
                suggestions={context.suggestions}
                problems={shown}
              />
              {shown.get("references") ? (
                <Alert tone="danger">{shown.get("references")}</Alert>
              ) : null}
            </div>
            <section aria-label="Preview" className="min-w-0 lg:sticky lg:top-0 lg:self-start">
              <FieldPreview
                fieldKey={key || "draft"}
                draft={draft}
                others={others}
                campaigns={context.campaigns}
                currency={context.currency}
                locale={context.locale}
                window={context.window}
                {...(context.dimensions ? { dimensions: context.dimensions } : {})}
              />
            </section>
          </div>
          <footer className="flex flex-col-reverse gap-2 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-6">
            {error || (touched && problems.size > 0) ? (
              <p role="alert" className="flex items-center gap-1 text-sm text-danger sm:mr-auto">
                <Icon name="alert" size={16} strokeWidth={2} />
                {error ?? listText ?? "Fix the marked problems first."}
              </p>
            ) : null}
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save field"}
            </Button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
