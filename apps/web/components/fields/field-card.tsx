"use client";

import { isGroup, type FieldCondition, type FieldRule } from "@backcast/core/fields";
import { Alert, Badge, Button, Card, cn, useToast } from "@backcast/ui";
import { useState, useTransition } from "react";
import {
  removeField,
  shareField,
  saveField,
  setFieldEnabled,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/actions.ts";
import {
  fieldLabel,
  MATCH_WORDS,
  OPERATOR_LABELS,
  outputText,
  type FieldView,
} from "../../lib/fields.ts";
import { FieldEditor, type EditorContext } from "./field-editor.tsx";
import { FieldPreview } from "./field-preview.tsx";
import { customReads, fieldReads } from "@backcast/core/fields";

/**
 * One field: what it resolved to over the last 30 days first, since the question people arrive
 * with is "why is this spend in this bucket", then its rules in words, what it reads and what
 * reads it. Owners and admins edit it in a dialog, turn it on or off, and reset or remove it.
 */
export function FieldCard({
  field,
  context,
  editable,
  target,
}: {
  field: FieldView;
  context: EditorContext;
  editable: boolean;
  target: { slug: string; brandId: string };
}) {
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"remove" | "share" | null>(null);
  const [pending, startTransition] = useTransition();
  const labels = new Map([
    ...(context.dimensions?.labels ?? []),
    ...context.fields.map((f) => [f.key, f.label] as const),
  ]);
  const others = new Map(context.fields.filter((f) => f.key !== field.key).map((f) => [f.key, f]));
  const reads = fieldReads(field).map((f) => fieldLabel(f, labels));
  const readBy = context.fields.filter((f) => customReads(f).includes(field.key));
  const toast = useToast();
  /** Runs a change; a success says `done` in a toast, a failure stays on the card. */
  const run = (change: () => Promise<{ error?: string }>, done?: string) => {
    setError(null);
    startTransition(async () => {
      const result = await change();
      if (result.error) setError(result.error);
      else if (done) toast(done);
      setConfirming(null);
    });
  };
  const headingId = `field-${field.key}`;
  return (
    <Card
      aria-labelledby={headingId}
      className={cn("flex flex-col gap-4 p-4 sm:p-5", !field.enabled && "bg-sunken")}
      role="region"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={headingId} className="font-display text-base font-semibold">
              {field.label}
            </h2>
            {!field.enabled ? <Badge>Off</Badge> : null}
            {field.source === "template" ? <Badge>Workspace field</Badge> : null}
            {field.overridesTemplate ? <Badge>Changed for this brand</Badge> : null}
          </div>
          <code className="text-xs text-muted">{field.key}</code>
        </div>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={field.enabled}
              aria-label={`Use ${field.label} in reports`}
              disabled={pending}
              onClick={() =>
                run(() => setFieldEnabled(target.slug, target.brandId, field.key, !field.enabled))
              }
              className="flex min-h-10 items-center gap-2 rounded-md px-1 text-sm text-text-2"
            >
              <span
                aria-hidden="true"
                className={
                  field.enabled
                    ? "flex h-6 w-10 items-center justify-end rounded-full bg-action p-0.5"
                    : "flex h-6 w-10 items-center justify-start rounded-full border border-border-strong bg-sunken p-0.5"
                }
              >
                <span className="size-5 rounded-full bg-surface shadow-sm" />
              </span>
              {field.enabled ? "On" : "Off"}
            </button>
            <FieldEditor
              field={field}
              context={context}
              save={(draft) => saveField(target.slug, target.brandId, draft)}
              trigger={{ label: "Edit rules", variant: "secondary" }}
            />
          </div>
        ) : null}
      </div>

      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}

      <FieldPreview
        fieldKey={field.key}
        draft={field}
        others={others}
        campaigns={context.campaigns}
        currency={context.currency}
        locale={context.locale}
        window={context.window}
        {...(context.dimensions ? { dimensions: context.dimensions } : {})}
      />

      <details className="group text-sm">
        <summary className="flex min-h-10 cursor-pointer items-center font-medium text-action">
          {field.rules.length === 1 ? "1 rule" : `${field.rules.length} rules`}
        </summary>
        <ol className="mt-2 flex list-decimal flex-col gap-1.5 pl-5 text-text-2">
          {field.rules.map((rule, i) => (
            <li key={i}>
              {ruleText(rule, labels)} → {outputText(rule.then, labels)}
            </li>
          ))}
        </ol>
        <p className="mt-2 text-text-2">Otherwise: {outputText(field.fallback, labels)}</p>
      </details>

      <dl className="flex flex-col gap-1 text-xs text-muted sm:flex-row sm:gap-6">
        <div className="flex gap-1">
          <dt>Reads:</dt>
          <dd>{reads.length > 0 ? reads.join(", ") : "nothing"}</dd>
        </div>
        <div className="flex gap-1">
          <dt>Used by:</dt>
          <dd>{readBy.length > 0 ? readBy.map((f) => f.label).join(", ") : "no other field"}</dd>
        </div>
      </dl>

      {editable && field.source === "brand" ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {confirming === "remove" ? (
            <>
              <span className="text-sm">
                {field.overridesTemplate
                  ? "Go back to the workspace's rules for this field?"
                  : `Remove ${field.label}? Reports grouped by it stop working.`}
              </span>
              <Button
                variant="danger"
                size="sm"
                disabled={pending}
                onClick={() => run(() => removeField(target.slug, target.brandId, field.key))}
              >
                {field.overridesTemplate ? "Reset" : "Remove"}
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirming(null)}>
                Keep it
              </Button>
            </>
          ) : confirming === "share" ? (
            <>
              <span className="text-sm">
                Make these rules the workspace&apos;s {field.label}? Every brand without its own
                gets them, and new brands start with them.
              </span>
              <Button
                size="sm"
                disabled={pending}
                onClick={() =>
                  run(
                    () => shareField(target.slug, target.brandId, field.key),
                    `${field.label} is now the workspace's, for every brand.`,
                  )
                }
              >
                Use for every brand
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirming(null)}>
                Not now
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" onClick={() => setConfirming("remove")}>
                {field.overridesTemplate ? "Reset to the workspace's" : "Remove field"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setConfirming("share")}>
                Use for every brand
              </Button>
            </>
          )}
        </div>
      ) : null}
    </Card>
  );
}

/** A rule's conditions in words, a group in brackets: "A, and (B, or C)". */
function ruleText(rule: FieldRule, labels: ReadonlyMap<string, string>): string {
  if (rule.when.length === 0) return "Every campaign";
  const join = (parts: string[], word: string) => parts.join(`, ${word} `);
  return join(
    rule.when.map((t) =>
      isGroup(t)
        ? `(${join(
            t.when.map((c) => conditionText(c, labels)),
            MATCH_WORDS[t.op].joiner,
          )})`
        : conditionText(t, labels),
    ),
    MATCH_WORDS[rule.match ?? "all"].joiner,
  );
}

function conditionText(c: FieldCondition, labels: ReadonlyMap<string, string>): string {
  const field = fieldLabel(c.field, labels);
  const op = OPERATOR_LABELS[c.op].replace(" (advanced)", "");
  if ("value" in c) return `${field} ${op} “${c.value}”`;
  if ("values" in c) return `${field} ${op} ${c.values.map((v) => `“${v}”`).join(", ")}`;
  if (c.op === "has_parts")
    return `${field} has at least ${c.parts} parts split on “${c.delimiter}”`;
  if (c.op === "matches") return `${field} matches /${c.pattern}/`;
  return `${field} ${op}`;
}
