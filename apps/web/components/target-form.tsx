"use client";

import { Alert, Button, Field, Input, Select, useToast } from "@backcast/ui";
import { Fragment, useActionState, useRef, useState } from "react";
import { acceptTargetDraft, addTarget } from "../app/(app)/w/[slug]/b/[brandId]/targets/actions.ts";
import { EFFORT_METRICS_NOTE } from "../lib/effort-note.ts";
import type { GoalFormState } from "../lib/goal-change.ts";
import { useDone } from "../lib/use-done.ts";

/** A choice in a list: the catalog and the database stay on the server, so the page passes these. */
export interface Option {
  value: string;
  label: string;
  /** With sourced metrics (ADR 0042): the source it's listed under, or "Custom metrics". */
  group?: string | undefined;
}

/** Options in their groups, in the order the groups first appear; ungrouped ones stand alone. */
function grouped(options: readonly Option[]): { group: string | undefined; options: Option[] }[] {
  const out: { group: string | undefined; options: Option[] }[] = [];
  for (const o of options) {
    const last = out.at(-1);
    if (last && last.group === o.group) last.options.push(o);
    else out.push({ group: o.group, options: [o] });
  }
  return out;
}

/**
 * A new target on an engagement or an effort. Internal unless the box saying it will be shared
 * it is ticked too. A refused send keeps what was picked and typed. A target on efforts (an
 * effort's, or an engagement's counting only its efforts) picks from `effortMetrics`: only what
 * their campaigns, sends and flows report, and the form says why (ADR 0042, item 64).
 *
 * With `draft`, it's an AI draft's form (ADR 0037): filled in with what was drafted, every field
 * still the person's to change, and **Accept** saving it as Add target does.
 */
export function TargetForm({
  slug,
  brandId,
  owner,
  today,
  choices,
  draft,
  onDone,
}: {
  slug: string;
  brandId: string;
  owner: { engagementId: string } | { effortId: string };
  /** The brand's today, the default start. */
  today: string;
  choices: { metrics: Option[]; rules: Option[]; periods: Option[]; effortMetrics?: Option[] };
  /** An AI draft to accept: its id and the form's fields as drafted. */
  draft?: { id: string; values: Record<string, string> };
  /** After a save: what the page does next. */
  onDone?: () => void;
}) {
  const toast = useToast();
  const [state, action, pending] = useActionState<GoalFormState, FormData>(
    draft
      ? // Accepting re-renders the page without the draft, taking this form with it, so it says
        // so here rather than in an effect that wouldn't run.
        async (prev: GoalFormState, data: FormData) => {
          const result = await acceptTargetDraft(prev, data);
          if (result.done && !result.error) {
            toast(result.done);
            onDone?.();
          }
          return result;
        }
      : addTarget,
    draft ? { values: draft.values } : {},
  );
  const form = useRef<HTMLFormElement>(null);
  useDone(draft ? {} : state, form);
  const v = state.values ?? {};
  const forEngagement = "engagementId" in owner;
  const [reads, setReads] = useState(v.reads ?? "brand");
  const onEfforts = !forEngagement || reads === "efforts";
  const metrics = onEfforts ? (choices.effortMetrics ?? []) : choices.metrics;
  const id = (name: string) => `${draft ? "draft" : "new"}-target-${name}`;
  return (
    <form ref={form} action={action} className="flex flex-col gap-3">
      {draft ? <input type="hidden" name="draftId" value={draft.id} /> : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      {"engagementId" in owner ? (
        <input type="hidden" name="engagementId" value={owner.engagementId} />
      ) : (
        <input type="hidden" name="effortId" value={owner.effortId} />
      )}
      {forEngagement ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-[13px] font-medium">Counts</legend>
          <Choice
            name="reads"
            value="brand"
            checked={reads === "brand"}
            onChange={() => setReads("brand")}
          >
            The whole brand
          </Choice>
          <Choice
            name="reads"
            value="efforts"
            checked={reads === "efforts"}
            onChange={() => setReads("efforts")}
          >
            Only this engagement&apos;s efforts
          </Choice>
        </fieldset>
      ) : null}
      <Field id={id("metric")} label="Metric" {...(onEfforts ? { help: EFFORT_METRICS_NOTE } : {})}>
        <Select
          // A new list when what it counts changes, so a metric only the other list has isn't kept.
          key={onEfforts ? "efforts" : "brand"}
          id={id("metric")}
          name="metricKey"
          defaultValue={v.metricKey ?? ""}
          {...(onEfforts ? { "aria-describedby": `${id("metric")}-help` } : {})}
        >
          <option value="">Pick a metric</option>
          {grouped(metrics).map(({ group, options }, i) => {
            const list = options.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ));
            return group ? (
              <optgroup key={`${i}-${group}`} label={group}>
                {list}
              </optgroup>
            ) : (
              <Fragment key={i}>{list}</Fragment>
            );
          })}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
        <Field id={id("rule")} label="Rule">
          <Select id={id("rule")} name="rule" defaultValue={v.rule ?? "reach"}>
            {choices.rules.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field id={id("period")} label="Judged">
          <Select id={id("period")} name="period" defaultValue={v.period ?? "month"}>
            {choices.periods.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id={id("value")}
          label="Value"
          help="In the metric's units: money in the brand's currency, 2.5 for 2.5%."
        >
          <Input
            id={id("value")}
            name="value"
            inputMode="decimal"
            required
            defaultValue={v.value ?? ""}
            aria-describedby={`${id("value")}-help`}
          />
        </Field>
        <Field id={id("from")} label="From">
          <Input
            id={id("from")}
            name="validFrom"
            type="date"
            required
            defaultValue={v.validFrom ?? today}
          />
        </Field>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="text-[13px] font-medium">Who sees it</legend>
        <Choice
          name="visibility"
          value="internal"
          checked={(v.visibility ?? "internal") === "internal"}
        >
          Internal: your team only
        </Choice>
        <Choice name="visibility" value="shared" checked={v.visibility === "shared"}>
          Shared: anyone you report to
        </Choice>
        <Choice type="checkbox" name="confirmShare" value="yes" checked={v.confirmShare === "yes"}>
          If it&apos;s shared: I understand it will show in reports for anyone you report to.
        </Choice>
      </fieldset>
      <Choice type="checkbox" name="isPrimary" value="yes" checked={v.isPrimary === "yes"}>
        Primary: the main target here (one per engagement or effort)
      </Choice>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending}>
          {draft ? (pending ? "Accepting…" : "Accept") : pending ? "Adding…" : "Add target"}
        </Button>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}

function Choice({
  type = "radio",
  name,
  value,
  checked,
  onChange,
  children,
}: {
  type?: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  onChange?: () => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-h-10 items-start gap-2.5 py-1 text-sm">
      <input
        type={type}
        name={name}
        value={value}
        defaultChecked={checked}
        {...(onChange ? { onChange } : {})}
        className="mt-0.5 size-5 shrink-0 accent-(--action)"
      />
      <span>{children}</span>
    </label>
  );
}
