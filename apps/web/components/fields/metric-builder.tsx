"use client";

import {
  Alert,
  Button,
  Field,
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

/** What the builder edits: nothing yet, a custom metric, or a calculated blend. */
export interface BuiltMetric {
  kind: "metric" | "blend";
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
 * As it's built, the server says which key it would save as: of one source a custom metric,
 * `metric.<key>@<source>`; the moment a second source is in it, a blend, which the dialog says
 * above the button, now "Save blend".
 */
export function MetricBuilder({
  metric,
  choices,
  save,
  preview,
  trigger,
}: {
  /** Null to build a new one. */
  metric: BuiltMetric | null;
  choices: BuilderChoices;
  save: Save;
  preview: Preview;
  trigger: { label: string; variant: "primary" | "secondary" };
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={metric ? `Edit ${metric.label}` : "New metric"}
      description={
        metric
          ? "A change applies to every date, earlier ones included, and is kept in the change log."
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
  choices,
  save,
  preview,
  close,
  onBusy,
}: {
  metric: BuiltMetric | null;
  choices: BuilderChoices;
  save: Save;
  preview: Preview;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const toast = useToast();
  const { options, sources } = choices;
  const [draft, setDraft] = useState<BuilderDraft>(() => draftOfMetric(metric));
  const [keyEdited, setKeyEdited] = useState(metric !== null);
  const [unitChosen, setUnitChosen] = useState(metric !== null);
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

  const blend = answer && "blend" in answer ? answer.blend : metric?.kind === "blend";
  const switched =
    metric !== null &&
    answer !== null &&
    "blend" in answer &&
    answer.blend !== (metric.kind === "blend");
  const sourceNames = (answer && "sources" in answer ? answer.sources : []).map(
    (s) => sources[s] ?? s,
  );

  const submit = () => {
    setTouched(true);
    setError(null);
    if (problems.size > 0 || unitProblem || draft.unit === "") return;
    if (answer && "problem" in answer) return;
    if (switched) return;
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
      toast(metric ? `${draft.label.trim()} saved.` : `${draft.label.trim()} added.`);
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
            {answer.blend ? (
              <Alert tone="info">
                This combines {listText(sourceNames)}, so it will be a blend: shown with each
                source&apos;s part, never as one number.
              </Alert>
            ) : null}
            {switched ? (
              <Alert tone="warning">
                {metric?.kind === "blend"
                  ? "This reads one source now, so it would be a custom metric, not this blend. Make a new metric for it."
                  : `This reads ${listText(sourceNames)} now, so it would be a blend, not this metric. Make a new one for it.`}
              </Alert>
            ) : null}
            <p className="text-xs text-muted">
              Saved as <code className="break-all">{answer.key}</code>
              {answer.blend ? "" : `, a metric of ${sourceNames[0] ?? "one source"}`}.
            </p>
          </>
        ) : null}
      </div>

      {error || (touched && (problems.size > 0 || unitProblem)) ? (
        <Alert tone="danger" role="alert">
          {error ?? "Fix the marked problems first."}
        </Alert>
      ) : null}
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" disabled={pending || switched}>
          {pending ? "Saving…" : blend ? "Save blend" : "Save metric"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** A metric picker, grouped by source, then the team's custom metrics and blends. */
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
