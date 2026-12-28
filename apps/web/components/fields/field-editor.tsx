"use client";

import type { FieldOutput, FieldRule } from "@backcast/core/fields";
import { Alert, Button, Field, focusProblemNext, Icon, Input } from "@backcast/ui";
import { useMemo, useRef, useState } from "react";
import type {
  FieldActionResult,
  FieldDraft,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/actions.ts";
import {
  cleanDraft,
  draftProblems,
  emptyRule,
  keyFromLabel,
  outputValues,
  type FieldView,
  type PreviewCampaign,
} from "../../lib/fields.ts";
import { FieldPreview, type DimensionPreviews } from "./field-preview.tsx";
import { RuleEditor } from "./rule-editor.tsx";
import { useAct } from "../../lib/use-action.ts";

/** What a new field starts from. */
export interface FieldStart {
  label: string;
  key: string;
  rules: readonly FieldRule[];
  fallback: FieldOutput | null;
}

export interface EditorContext {
  /** Every field the brand has, this one included when editing. */
  fields: readonly FieldView[];
  campaigns: readonly PreviewCampaign[];
  currency: string;
  locale: string | undefined;
  /** The preview's days, in words. */
  window: string;
  suggestions: Partial<Record<string, readonly string[]>>;
  /** The dimensions a rule can read (ADR 0043), by label, and their values for the preview. */
  dimensions: DimensionPreviews;
}

/**
 * An AI draft the editor opens with (ADR 0037): a new field, or the field being edited changed as
 * drafted, saved with **Accept**. Text the check flagged numbers in (its name, a value) keeps Accept
 * off while it's left as drafted, until the person ticks that they checked it.
 */
export interface FieldDraftStart {
  values: FieldStart;
  /** The drafted name and values the check flagged numbers in, as drafted. */
  flagged: readonly string[];
}

/**
 * Adds or edits a field in a modal dialog: label and key, the rules, the fallback, and beside them
 * what the field resolves to over the last 30 days, recomputed on every change from the same
 * evaluator the reports use. A problem shows under the control it's about, and Save waits until
 * there are none, so a broken pattern never reaches the server.
 */
export function FieldEditor({
  field,
  start,
  draft: drafted,
  context,
  save,
  onSaved,
  trigger,
}: {
  /** Null to add a field. */
  field: FieldView | null;
  /** A new field's starting name, key and rules: a template's (ADR 0045, amended at build). */
  start?: FieldStart;
  /** An AI draft to review and accept: a new field (`field` null) or a change to `field`. */
  draft?: FieldDraftStart;
  context: EditorContext;
  save: (draft: FieldDraft) => Promise<FieldActionResult>;
  /** Once it's saved and the dialog has closed. */
  onSaved?: () => void;
  trigger: {
    label: string;
    variant: "primary" | "secondary" | "ghost";
    size?: "sm" | "md";
    /** Names the button when its label alone wouldn't ("Use Channel"). */
    name?: string;
  };
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const initial = drafted?.values ?? field ?? start ?? null;
  const [label, setLabel] = useState(initial?.label ?? "");
  const [key, setKey] = useState(initial?.key ?? "");
  const [keyEdited, setKeyEdited] = useState(initial !== null);
  const [rules, setRules] = useState<FieldRule[]>(initial ? [...initial.rules] : [emptyRule()]);
  const [fallback, setFallback] = useState<FieldOutput | null>(initial?.fallback ?? null);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [vouched, setVouched] = useState(false);
  const [act, pending] = useAct();

  const others = useMemo(
    () => new Map(context.fields.filter((f) => f.key !== key).map((f) => [f.key, f] as const)),
    [context.fields, key],
  );
  const draft = cleanDraft({ label: label.trim(), rules, fallback });
  const problems = draftProblems(key, draft, others);
  // Flagged text from an AI draft that's still as drafted: the name, or a value a rule gives.
  const values = new Set(outputValues(draft));
  const stillFlagged = (drafted?.flagged ?? []).filter((t) => t === draft.label || values.has(t));
  const unvouched = stillFlagged.length > 0 && !vouched;
  // Until Save is tried, only what's typed wrong shows, not what's still empty.
  const shown = touched
    ? problems
    : new Map(
        [...problems].filter(
          ([path, text]) => path !== "label" && path !== "key" && text !== "can't be empty",
        ),
      );
  const titleId = drafted
    ? "field-editor-draft"
    : `field-editor-${field?.key ?? (start ? `template-${start.key}` : "new")}`;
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
    setLabel(initial?.label ?? "");
    setKey(initial?.key ?? "");
    setKeyEdited(initial !== null);
    setRules(initial ? [...initial.rules] : [emptyRule()]);
    setFallback(initial?.fallback ?? null);
    setError(null);
    setTouched(false);
    setVouched(false);
    dialog.current?.showModal();
  };
  const submit = () => {
    setTouched(true);
    setError(null);
    if (problems.size > 0 || unvouched) return;
    act(() => save({ key, ...draft }), {
      onError: setError,
      within: dialog,
      onDone: () => {
        dialog.current?.close();
        onSaved?.();
      },
    });
  };

  return (
    <>
      <Button
        variant={trigger.variant}
        size={trigger.size ?? "md"}
        onClick={open}
        aria-haspopup="dialog"
        aria-label={trigger.name}
      >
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
            focusProblemNext(e.currentTarget);
          }}
        >
          <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
            <h2 id={titleId} className="font-display text-lg font-semibold">
              {drafted
                ? "Review the draft"
                : field
                  ? `Edit ${field.label}`
                  : start
                    ? `New field: ${start.label}`
                    : "New field"}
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
                dimensions={context.dimensions.offered}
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
                dimensions={context.dimensions}
              />
            </section>
          </div>
          {stillFlagged.length > 0 ? (
            <label className="flex min-h-10 items-center gap-2.5 border-t border-border px-4 py-2 text-sm sm:px-6">
              <input
                type="checkbox"
                checked={vouched}
                onChange={(e) => setVouched(e.target.checked)}
                className="size-5 shrink-0 accent-(--action)"
              />
              <span>
                I checked the numbers in {stillFlagged.map((t) => `“${t}”`).join(", ")}: the check
                couldn&apos;t trace them to the data.
              </span>
            </label>
          ) : null}
          <footer className="flex flex-col-reverse gap-2 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-end sm:px-6">
            {error || (touched && (problems.size > 0 || unvouched)) ? (
              <p role="alert" className="flex items-center gap-1 text-sm text-danger sm:mr-auto">
                <Icon name="alert" size={16} strokeWidth={2} />
                {error ??
                  (problems.size > 0
                    ? (listText ?? "Fix the marked problems first.")
                    : "Change the flagged text, or tick that you checked the numbers in it.")}
              </p>
            ) : null}
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              Cancel
            </Button>
            <Button type="submit" pending={pending}>
              {pending ? "Saving…" : drafted ? "Accept" : "Save field"}
            </Button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
