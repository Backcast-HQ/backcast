"use client";

import { Alert, Button, Field, Input, Select } from "@backcast/ui";
import { Fragment, useActionState, useRef } from "react";
import { addTarget } from "../app/(app)/w/[slug]/b/[brandId]/targets/actions.ts";
import type { GoalFormState } from "../lib/goal-change.ts";
import { useDone } from "../lib/use-done.ts";

/** A choice in a list: the catalog and the database stay on the server, so the page passes these. */
export interface Option {
  value: string;
  label: string;
  /** With sourced metrics (ADR 0042): the source it's listed under, or "Blends". */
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
 * it is ticked too. A refused send keeps what was picked and typed.
 */
export function TargetForm({
  slug,
  brandId,
  owner,
  today,
  choices,
}: {
  slug: string;
  brandId: string;
  owner: { engagementId: string } | { effortId: string };
  /** The brand's today, the default start. */
  today: string;
  choices: { metrics: Option[]; rules: Option[]; periods: Option[] };
}) {
  const [state, action, pending] = useActionState<GoalFormState, FormData>(addTarget, {});
  const form = useRef<HTMLFormElement>(null);
  useDone(state, form);
  const v = state.values ?? {};
  const forEngagement = "engagementId" in owner;
  const id = (name: string) => `new-target-${name}`;
  return (
    <form ref={form} action={action} className="flex flex-col gap-3">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      {"engagementId" in owner ? (
        <input type="hidden" name="engagementId" value={owner.engagementId} />
      ) : (
        <input type="hidden" name="effortId" value={owner.effortId} />
      )}
      <Field id={id("metric")} label="Metric">
        <Select id={id("metric")} name="metricKey" defaultValue={v.metricKey ?? ""}>
          <option value="">Pick a metric</option>
          {grouped(choices.metrics).map(({ group, options }, i) => {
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
      {forEngagement ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="text-[13px] font-medium">Counts</legend>
          <Choice name="reads" value="brand" checked={(v.reads ?? "brand") === "brand"}>
            The whole brand
          </Choice>
          <Choice name="reads" value="efforts" checked={v.reads === "efforts"}>
            Only this engagement&apos;s efforts
          </Choice>
        </fieldset>
      ) : null}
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
          {pending ? "Adding…" : "Add target"}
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
  children,
}: {
  type?: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="flex min-h-10 items-start gap-2.5 py-1 text-sm">
      <input
        type={type}
        name={name}
        value={value}
        defaultChecked={checked}
        className="mt-0.5 size-5 shrink-0 accent-(--action)"
      />
      <span>{children}</span>
    </label>
  );
}
