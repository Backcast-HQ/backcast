"use client";

import {
  Alert,
  Button,
  Field,
  focusProblemNext,
  Icon,
  Input,
  Modal,
  ModalButtons,
  Select,
  useToast,
} from "@backcast/ui";
import {
  CALCULATIONS,
  CUSTOM_METRIC_UNITS,
  type CustomMetricUnit,
} from "@backcast/core/custom-metrics";
import type { MetricNode } from "@backcast/core/custom-metrics";
import { useEffect, useId, useState, useTransition } from "react";
import type {
  MetricActionResult,
  MetricPreview,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/metric-actions.ts";
import { keyFromLabel } from "../../lib/fields.ts";
import {
  builderProblems,
  CALCULATION_LABELS,
  draftDefinition,
  draftSteps,
  emptyDraft,
  FILTER_OPERATORS,
  needsValue,
  SCALES,
  UNIT_LABELS,
  whereFor,
  type BuilderDraft,
  type ConditionDraft,
  type ConditionField,
  type MetricOption,
  type OperandDraft,
  type SourceDraft,
} from "../../lib/metric-builder.ts";
import { OPERATOR_LABELS } from "../../lib/fields.ts";

/** What the builder edits: nothing yet, or a custom metric. */
export interface BuiltMetric {
  key: string;
  label: string;
  direction: "up" | "down" | "neutral";
  unit: CustomMetricUnit | null;
  definition: MetricNode;
}

type Save = (draft: {
  key: string;
  label: string;
  direction: "up" | "down" | "neutral";
  unit: CustomMetricUnit;
  definition: MetricNode;
}) => Promise<MetricActionResult>;
type Preview = (key: string, definition: MetricNode) => Promise<MetricPreview>;

const DIRECTIONS = [
  { value: "up", label: "Up is good" },
  { value: "down", label: "Down is good" },
  { value: "neutral", label: "Neither" },
] as const;

/**
 * An AI draft the builder opens with (ADR 0037): a new metric, filled in from the draft, saved with
 * **Accept**. Numbers the check flagged in its name keep Accept off until the name changes or the
 * person says they're right.
 */
export interface DraftStart {
  metric: BuiltMetric;
  /** The flagged numbers in its name, as written. */
  labelFlags: readonly string[];
}

/** The builder's choices, shared by every row of it. */
export interface BuilderChoices {
  options: readonly MetricOption[];
  fields: readonly ConditionField[];
  /** Each source's name, by key. */
  sources: Readonly<Record<string, string>>;
}

/**
 * Builds or edits a custom metric (ADR 0044, Decision 9) in a dialog: filter one metric by
 * conditions on its sources' own dimensions, or calculate one metric with another or a number.
 * As it's built, the server says which key it would save as and the sources it reads:
 * `metric.<key>@<source>` for one source, `metric.<key>` for several (ADR 0045). Either way it's a
 * custom metric.
 */
export function MetricBuilder({
  metric,
  draft,
  choices,
  save,
  preview,
  trigger,
}: {
  /** Null to build a new one. */
  metric: BuiltMetric | null;
  /** A new one from an AI draft, filled in to change and accept. */
  draft?: DraftStart;
  choices: BuilderChoices;
  save: Save;
  preview: Preview;
  trigger: { label: string; variant: "primary" | "secondary" };
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={metric ? `Edit ${metric.label}` : draft ? "Review the draft" : "New metric"}
      description={
        metric
          ? "A change applies to every date, earlier ones included, and is kept in the change log."
          : draft
            ? "Drafted by AI. Change anything, then accept it to add it to this brand."
            : "Filter a metric, or calculate one from others. Each side is added up over the period first."
      }
      locked={busy}
      className="w-[min(680px,calc(100vw-32px))]"
      trigger={(open) => (
        <Button
          variant={trigger.variant}
          size={metric ? "sm" : "md"}
          onClick={open}
          aria-haspopup="dialog"
        >
          {trigger.label}
        </Button>
      )}
    >
      {(close) => (
        <BuilderForm
          metric={metric}
          {...(draft ? { draft } : {})}
          choices={choices}
          save={save}
          preview={preview}
          close={close}
          onBusy={setBusy}
        />
      )}
    </Modal>
  );
}

function draftOfMetric(metric: BuiltMetric | null): BuilderDraft {
  const base = emptyDraft();
  if (!metric) return base;
  return {
    ...base,
    ...(draftSteps(metric.definition) ?? {}),
    key: metric.key,
    label: metric.label,
    direction: metric.direction,
    unit: metric.unit ?? "",
  };
}

function BuilderForm({
  metric,
  draft: start,
  choices,
  save,
  preview,
  close,
  onBusy,
}: {
  metric: BuiltMetric | null;
  draft?: DraftStart;
  choices: BuilderChoices;
  save: Save;
  preview: Preview;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const toast = useToast();
  const { options, sources } = choices;
  const [draft, setDraft] = useState<BuilderDraft>(() =>
    draftOfMetric(metric ?? start?.metric ?? null),
  );
  const [keyEdited, setKeyEdited] = useState(metric !== null || start !== undefined);
  const [unitChosen, setUnitChosen] = useState(metric !== null || start !== undefined);
  const [vouched, setVouched] = useState(false);
  // Numbers flagged in an AI draft's name, while the name is still as drafted.
  const unvouched =
    start !== undefined &&
    start.labelFlags.length > 0 &&
    draft.label.trim() === start.metric.label &&
    !vouched;
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<MetricPreview | null>(null);
  const [pending, startTransition] = useTransition();
  const steps = metric ? draftSteps(metric.definition) !== null : true;
  const problems = builderProblems(draft, metric === null);
  const unitProblem =
    draft.unit === "" ? "Choose what its value is in: it divides or multiplies two metrics." : null;
  const shown = touched ? problems : new Map<string, string>();
  const change = (next: Partial<BuilderDraft>) => setDraft((d) => ({ ...d, ...next }));
  const definition = steps
    ? draftDefinition(draft)
    : (metric?.definition ?? draftDefinition(draft));
  const ready = [...problems.keys()].every((k) => k === "label" || k === "key");

  // Ask the server what this would save as whenever its steps change, once they're complete.
  const signature = JSON.stringify(definition);
  useEffect(() => {
    if (!ready) {
      setAnswer(null);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void preview(draft.key, definition).then((a) => {
        if (!live) return;
        setAnswer(a);
        if (!unitChosen && "unit" in a) {
          setDraft((d) => ({ ...d, unit: a.unit ?? "" }));
        }
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // The draft's key only names the preview; the steps decide it.
  }, [signature, ready, unitChosen]);

  const sourceNames = (answer && "sources" in answer ? answer.sources : []).map(
    (s) => sources[s] ?? s,
  );

  const submit = () => {
    setTouched(true);
    setError(null);
    if (problems.size > 0 || unitProblem || draft.unit === "") return;
    if (answer && "problem" in answer) return;
    if (unvouched) return;
    onBusy(true);
    startTransition(async () => {
      let result: MetricActionResult;
      try {
        result = await save({
          key: draft.key,
          label: draft.label.trim(),
          direction: draft.direction,
          unit: draft.unit as CustomMetricUnit,
          definition,
        });
      } catch {
        result = { error: "It wasn't saved. Try again." };
      } finally {
        onBusy(false);
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      toast(
        metric
          ? `${draft.label.trim()} saved.`
          : start
            ? `${draft.label.trim()} accepted and added.`
            : `${draft.label.trim()} added.`,
      );
      close();
    });
  };

  const of = options.find((o) => o.key === draft.of);
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
        focusProblemNext(e.currentTarget);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-label`} label="Name" error={shown.get("label")}>
          <Input
            id={`${id}-label`}
            value={draft.label}
            aria-invalid={shown.has("label") || undefined}
            aria-describedby={shown.has("label") ? `${id}-label-error` : undefined}
            onChange={(e) =>
              change({
                label: e.target.value,
                ...(keyEdited ? {} : { key: keyFromLabel(e.target.value) }),
              })
            }
          />
        </Field>
        <Field
          id={`${id}-key`}
          label="Key"
          help={metric ? "Set when it was made." : "Lowercase letters, numbers and underscores."}
          error={shown.get("key")}
        >
          <Input
            id={`${id}-key`}
            className="font-mono"
            value={draft.key}
            readOnly={metric !== null}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={shown.has("key") || undefined}
            aria-describedby={shown.has("key") ? `${id}-key-error` : `${id}-key-help`}
            onChange={(e) => {
              setKeyEdited(true);
              change({ key: e.target.value });
            }}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-direction`} className="text-[13px] font-medium">
            Good news is
          </label>
          <Select
            id={`${id}-direction`}
            value={draft.direction}
            onChange={(e) => change({ direction: e.target.value as BuilderDraft["direction"] })}
          >
            {DIRECTIONS.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-unit`} className="text-[13px] font-medium">
            Its value is
          </label>
          <Select
            id={`${id}-unit`}
            value={draft.unit}
            aria-invalid={(touched && unitProblem !== null) || undefined}
            aria-describedby={touched && unitProblem ? `${id}-unit-error` : undefined}
            onChange={(e) => {
              setUnitChosen(true);
              change({ unit: e.target.value as BuilderDraft["unit"] });
            }}
          >
            <option value="">Choose…</option>
            {CUSTOM_METRIC_UNITS.map((u) => (
              <option key={u} value={u}>
                {UNIT_LABELS[u]}
              </option>
            ))}
          </Select>
          {touched && unitProblem ? (
            <span id={`${id}-unit-error`} className="flex items-center gap-1 text-xs text-danger">
              <Icon name="alert" size={14} strokeWidth={2} />
              {unitProblem}
            </span>
          ) : null}
        </div>
      </div>

      {steps ? (
        <>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1.5 text-[13px] font-medium">How</legend>
            <div className="flex flex-wrap gap-x-4">
              {(
                [
                  ["filter", "Filter a metric"],
                  ["calculate", "Calculate"],
                ] as const
              ).map(([how, label]) => (
                <label key={how} className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={`${id}-how`}
                    value={how}
                    checked={draft.how === how}
                    onChange={() => change({ how })}
                    className="size-5 accent-(--action)"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>

          {draft.how === "filter" ? (
            <div className="flex flex-col gap-3">
              <Field id={`${id}-of`} label="Metric to filter" error={shown.get("of")}>
                <MetricSelect
                  id={`${id}-of`}
                  value={draft.of}
                  options={options}
                  invalid={shown.has("of")}
                  onChange={(key) => {
                    const picked = options.find((o) => o.key === key);
                    change({ of: key, where: whereFor(picked?.sources ?? [], draft.where) });
                  }}
                />
              </Field>
              {of
                ? draft.where.map((w, i) => (
                    <SourceConditions
                      key={w.source}
                      id={`${id}-where-${i}`}
                      draft={w}
                      sourceName={sources[w.source] ?? w.source}
                      fields={choices.fields}
                      problems={(j) => shown.get(`where.${i}.${j}`)}
                      onChange={(next) =>
                        change({ where: draft.where.map((x, k) => (k === i ? next : x)) })
                      }
                    />
                  ))
                : null}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <Operand
                id={`${id}-left`}
                label="First"
                value={draft.left}
                options={options}
                problem={shown.get("left")}
                onChange={(left) => change({ left })}
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-op`} className="text-[13px] font-medium">
                  Then
                </label>
                <Select
                  id={`${id}-op`}
                  value={draft.op}
                  onChange={(e) => change({ op: e.target.value as BuilderDraft["op"] })}
                >
                  {CALCULATIONS.map((c) => (
                    <option key={c} value={c}>
                      {CALCULATION_LABELS[c].word} ({CALCULATION_LABELS[c].symbol})
                    </option>
                  ))}
                </Select>
              </div>
              <Operand
                id={`${id}-right`}
                label="Second"
                value={draft.right}
                options={options}
                problem={shown.get("right")}
                onChange={(right) => change({ right })}
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor={`${id}-scale`} className="text-[13px] font-medium">
                  Then multiply by
                </label>
                <Select
                  id={`${id}-scale`}
                  value={String(draft.scale)}
                  onChange={(e) => change({ scale: Number(e.target.value) })}
                >
                  {SCALES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-text-2">
          Its steps were built another way, so only its name, unit and direction can change here.
        </p>
      )}

      <div aria-live="polite" className="flex flex-col gap-2">
        {answer && "problem" in answer ? (
          <Alert tone="warning">{answer.problem}</Alert>
        ) : answer ? (
          <>
            {answer.sameOrders && answer.sameOrders.length > 0 ? (
              <Alert tone="warning">
                This adds {listText(answer.sameOrders.map((s) => sources[s] ?? s))} revenue for the
                same orders: every subscription charge is also a store order, so that money counts
                twice. Divide them instead to read the subscription share. It can still be saved.
              </Alert>
            ) : null}
            <p className="text-xs text-muted">
              Saved as <code className="break-all">{answer.key}</code>, a metric of{" "}
              {listText(sourceNames)}.
            </p>
          </>
        ) : null}
      </div>

      {start && start.labelFlags.length > 0 && draft.label.trim() === start.metric.label ? (
        <label className="flex min-h-10 items-center gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={vouched}
            onChange={(e) => setVouched(e.target.checked)}
            className="size-5 shrink-0 accent-(--action)"
          />
          <span>
            I checked the numbers in its name ({start.labelFlags.join(", ")}): the check
            couldn&apos;t trace them to the data.
          </span>
        </label>
      ) : null}
      {error || (touched && (problems.size > 0 || unitProblem || unvouched)) ? (
        <Alert tone="danger" role="alert">
          {error ??
            (problems.size > 0 || unitProblem
              ? "Fix the marked problems first."
              : "Change its name, or tick that you checked the numbers in it.")}
        </Alert>
      ) : null}
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : start ? "Accept" : "Save metric"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** A metric picker, grouped by source, then the team's custom metrics. */
function MetricSelect({
  id,
  value,
  options,
  invalid,
  onChange,
  withNumber,
}: {
  id: string;
  value: string;
  options: readonly MetricOption[];
  invalid?: boolean;
  onChange: (key: string) => void;
  withNumber?: boolean;
}) {
  const groups = [...new Set(options.map((o) => o.group))];
  return (
    <Select
      id={id}
      value={value}
      aria-invalid={invalid || undefined}
      aria-describedby={invalid ? `${id}-error` : undefined}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Choose a metric…</option>
      {withNumber ? <option value={NUMBER}>A number</option> : null}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {options
            .filter((o) => o.group === g)
            .map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
        </optgroup>
      ))}
    </Select>
  );
}

const NUMBER = "#number";

/** One side of a calculation: a metric, or a number. */
function Operand({
  id,
  label,
  value,
  options,
  problem,
  onChange,
}: {
  id: string;
  label: string;
  value: OperandDraft;
  options: readonly MetricOption[];
  problem: string | undefined;
  onChange: (next: OperandDraft) => void;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <Field
          id={`${id}-metric`}
          label={label}
          error={value.kind === "metric" ? problem : undefined}
        >
          <MetricSelect
            id={`${id}-metric`}
            value={value.kind === "number" ? NUMBER : value.key}
            options={options}
            invalid={value.kind === "metric" && problem !== undefined}
            withNumber
            onChange={(key) =>
              onChange(key === NUMBER ? { kind: "number", value: "" } : { kind: "metric", key })
            }
          />
        </Field>
      </div>
      {value.kind === "number" ? (
        <div className="sm:w-40">
          <Field id={`${id}-number`} label={`${label}: the number`} error={problem}>
            <Input
              id={`${id}-number`}
              inputMode="decimal"
              className="font-mono"
              value={value.value}
              aria-invalid={problem !== undefined || undefined}
              aria-describedby={problem ? `${id}-number-error` : undefined}
              onChange={(e) => onChange({ kind: "number", value: e.target.value })}
            />
          </Field>
        </div>
      ) : null}
    </div>
  );
}

/** One source's conditions: all of them or any, each a field, an operator and a value. */
function SourceConditions({
  id,
  draft,
  sourceName,
  fields,
  problems,
  onChange,
}: {
  id: string;
  draft: SourceDraft;
  sourceName: string;
  fields: readonly ConditionField[];
  problems: (index: number) => string | undefined;
  onChange: (next: SourceDraft) => void;
}) {
  const set = (j: number, next: Partial<ConditionDraft>) =>
    onChange({
      ...draft,
      conditions: draft.conditions.map((c, k) => (k === j ? { ...c, ...next } : c)),
    });
  return (
    <fieldset className="flex flex-col gap-3 rounded-md border border-border p-3">
      <legend className="px-1 text-[13px] font-medium">
        For {sourceName} data, count rows where
      </legend>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-match`} className="text-xs text-text-2">
          Which conditions must hold
        </label>
        <Select
          id={`${id}-match`}
          value={draft.match}
          onChange={(e) => onChange({ ...draft, match: e.target.value as SourceDraft["match"] })}
        >
          <option value="all">All of these</option>
          <option value="any">Any of these</option>
        </Select>
      </div>
      <ol className="flex flex-col gap-3">
        {draft.conditions.map((c, j) => {
          const cid = `${id}-${j}`;
          const problem = problems(j);
          return (
            <li
              key={j}
              className="flex flex-col gap-2 rounded-md bg-sunken p-2 sm:flex-row sm:items-end"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <label htmlFor={`${cid}-field`} className="text-xs text-text-2">
                  Condition {j + 1}: field
                </label>
                <Select
                  id={`${cid}-field`}
                  value={c.field}
                  onChange={(e) => set(j, { field: e.target.value })}
                >
                  {fields.map((f) => (
                    <option key={f.key} value={f.key}>
                      {f.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="flex flex-col gap-1.5 sm:w-40">
                <label htmlFor={`${cid}-op`} className="text-xs text-text-2">
                  Condition {j + 1}: test
                </label>
                <Select
                  id={`${cid}-op`}
                  value={c.op}
                  onChange={(e) => set(j, { op: e.target.value as ConditionDraft["op"] })}
                >
                  {FILTER_OPERATORS.map((op) => (
                    <option key={op} value={op}>
                      {OPERATOR_LABELS[op]}
                    </option>
                  ))}
                </Select>
              </div>
              {needsValue(c.op) ? (
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <label htmlFor={`${cid}-value`} className="text-xs text-text-2">
                    Condition {j + 1}: value
                  </label>
                  <Input
                    id={`${cid}-value`}
                    value={c.value}
                    aria-invalid={problem !== undefined || undefined}
                    aria-describedby={problem ? `${cid}-value-error` : undefined}
                    onChange={(e) => set(j, { value: e.target.value })}
                  />
                  {problem ? (
                    <span
                      id={`${cid}-value-error`}
                      className="flex items-center gap-1 text-xs text-danger"
                    >
                      <Icon name="alert" size={14} strokeWidth={2} />
                      {problem}
                    </span>
                  ) : null}
                </div>
              ) : null}
              {draft.conditions.length > 1 ? (
                <button
                  type="button"
                  aria-label={`Remove condition ${j + 1}`}
                  onClick={() =>
                    onChange({ ...draft, conditions: draft.conditions.filter((_, k) => k !== j) })
                  }
                  className="flex size-11 shrink-0 items-center justify-center self-end rounded-md hover:bg-ghost-hover"
                >
                  <Icon name="close" size={16} />
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            onChange({
              ...draft,
              conditions: [
                ...draft.conditions,
                { field: "campaign_name", op: "contains", value: "" },
              ],
            })
          }
        >
          Add a condition
        </Button>
      </div>
    </fieldset>
  );
}

/** "A", "A and B", "A, B and C". */
function listText(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
