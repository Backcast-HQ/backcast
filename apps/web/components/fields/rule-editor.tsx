"use client";

import {
  CAMPAIGN_FIELDS,
  FIELD_MATCHES,
  FIELD_OPERATORS,
  isGroup,
  MAX_CONDITIONS,
  MAX_PART,
  MAX_RULES,
  type FieldCondition,
  type FieldGroup,
  type FieldMatch,
  type FieldOperator,
  type FieldOutput,
  type FieldRule,
  type FieldTest,
} from "@backcast/core/fields";
import { Button, cn, Icon, Input, Select } from "@backcast/ui";
import { useId } from "react";
import {
  CAMPAIGN_FIELD_LABELS,
  conditionFor,
  emptyGroup,
  emptyRule,
  MATCH_WORDS,
  OPERATOR_LABELS,
} from "../../lib/fields.ts";

export const selectClass =
  "h-10 rounded-md border border-border-strong bg-surface px-2 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none aria-invalid:border-danger";

interface Props {
  rules: FieldRule[];
  fallback: FieldOutput | null;
  onChange: (next: { rules: FieldRule[]; fallback: FieldOutput | null }) => void;
  /** Other custom fields a rule may read, by key and label. */
  customFields: readonly { key: string; label: string }[];
  /** A source's own dimensions a rule may read (ADR 0043), by key and label; none when off. */
  dimensions?: readonly { key: string; label: string }[];
  /** Values seen per campaign field, offered as suggestions. */
  suggestions: Partial<Record<string, readonly string[]>>;
  /** Problems by path, such as "rules.0.when.1.value". */
  problems: ReadonlyMap<string, string>;
}

/**
 * A field's rules as rules, not JSON: each one is "if" conditions and a "then" answer, run in
 * order, the first match winning, so moving a rule is a first-class action.
 */
export function RuleEditor({
  rules,
  fallback,
  onChange,
  customFields,
  dimensions = [],
  suggestions,
  problems,
}: Props) {
  const setRules = (next: FieldRule[]) => onChange({ rules: next, fallback });
  const update = (i: number, rule: FieldRule) =>
    setRules(rules.map((r, j) => (j === i ? rule : r)));
  const move = (i: number, by: number) => {
    const next = [...rules];
    const [rule] = next.splice(i, 1);
    if (rule) next.splice(i + by, 0, rule);
    setRules(next);
  };
  const fields = [
    ...CAMPAIGN_FIELDS.map((f) => ({ key: f, label: CAMPAIGN_FIELD_LABELS[f] })),
    ...dimensions,
    ...customFields,
  ];
  // A field's whole value as an output comes with dimensions (ADR 0043).
  const whole = dimensions.length > 0;
  return (
    <div className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {rules.map((rule, i) => (
          <li key={i} className="flex flex-col gap-3 rounded-lg border border-border bg-sunken p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">Rule {i + 1}</span>
              <div className="flex gap-1">
                <IconButton
                  label={`Move rule ${i + 1} up`}
                  icon="up"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                />
                <IconButton
                  label={`Move rule ${i + 1} down`}
                  icon="down"
                  disabled={i === rules.length - 1}
                  onClick={() => move(i, 1)}
                />
                <IconButton
                  label={`Remove rule ${i + 1}`}
                  icon="close"
                  onClick={() => setRules(rules.filter((_, j) => j !== i))}
                />
              </div>
            </div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[13px] font-medium">If</legend>
              {rule.when.length === 0 ? <p className="text-sm text-muted">Every campaign</p> : null}
              {rule.when.length > 1 ? (
                <MatchPicker
                  label={`Rule ${i + 1}: all or any of these are true`}
                  match={rule.match ?? "all"}
                  // "All" is left unsaid, so rules saved before "any" existed read the same.
                  onChange={(match) => {
                    const { match: _match, ...rest } = rule;
                    update(i, match === "any" ? { ...rest, match } : rest);
                  }}
                />
              ) : null}
              {rule.when.map((t, ti) => {
                const setTest = (next: FieldTest) =>
                  update(i, { ...rule, when: rule.when.map((x, j) => (j === ti ? next : x)) });
                // Below two entries the picker hides, so "any" goes with it rather than linger.
                const remove = () => {
                  const { match: _match, ...rest } = rule;
                  const when = rule.when.filter((_, j) => j !== ti);
                  update(i, when.length < 2 ? { ...rest, when } : { ...rule, when });
                };
                const joiner = ti === 0 ? null : MATCH_WORDS[rule.match ?? "all"].joiner;
                return isGroup(t) ? (
                  <GroupBox
                    key={ti}
                    label={`Rule ${i + 1}, group ${ti + 1}`}
                    group={t}
                    joiner={joiner}
                    fields={fields}
                    suggestions={suggestions}
                    path={`rules.${i}.when.${ti}`}
                    problems={problems}
                    onChange={setTest}
                    onRemove={remove}
                  />
                ) : (
                  <ConditionRow
                    key={ti}
                    label={`Rule ${i + 1}, condition ${ti + 1}`}
                    condition={t}
                    fields={fields}
                    suggestions={suggestions[t.field] ?? []}
                    path={`rules.${i}.when.${ti}`}
                    problems={problems}
                    joiner={joiner}
                    onChange={setTest}
                    onRemove={remove}
                  />
                );
              })}
              <div className="flex flex-wrap gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={rule.when.length >= MAX_CONDITIONS}
                  onClick={() =>
                    update(i, {
                      ...rule,
                      when: [...rule.when, { field: "campaign_name", op: "contains", value: "" }],
                    })
                  }
                >
                  Add a condition
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={rule.when.length >= MAX_CONDITIONS}
                  onClick={() =>
                    update(i, { ...rule, when: [...rule.when, emptyGroup(rule.match ?? "all")] })
                  }
                >
                  Add a group
                </Button>
              </div>
            </fieldset>
            <OutputEditor
              legend="Then the value is"
              output={rule.then}
              allowNone={false}
              fields={fields}
              whole={whole}
              path={`rules.${i}.then`}
              problems={problems}
              onChange={(then) => {
                if (then) update(i, { ...rule, then });
              }}
            />
          </li>
        ))}
      </ol>
      <Button
        variant="secondary"
        className="self-start"
        disabled={rules.length >= MAX_RULES}
        onClick={() => setRules([...rules, emptyRule()])}
      >
        Add a rule
      </Button>
      <div className="rounded-lg border border-dashed border-border-strong p-3">
        <OutputEditor
          legend="When no rule matches, the value is"
          output={fallback}
          allowNone
          fields={fields}
          whole={whole}
          path="fallback"
          problems={problems}
          onChange={(next) => onChange({ rules, fallback: next })}
        />
      </div>
    </div>
  );
}

function IconButton({
  label,
  icon,
  disabled,
  onClick,
  className,
}: {
  label: string;
  icon: "up" | "down" | "close";
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn("text-text-2", className)}
    >
      {/* The kit's arrows point diagonally; a turn makes them point up and down. */}
      <Icon name={icon} size={16} className={icon === "close" ? undefined : "-rotate-45"} />
    </Button>
  );
}

/** "All" or "any" of the conditions below, as a short select. */
function MatchPicker({
  label,
  match,
  onChange,
}: {
  label: string;
  match: FieldMatch;
  onChange: (match: FieldMatch) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Select
        aria-label={label}
        className="w-24"
        value={match}
        onChange={(e) => onChange(e.target.value as FieldMatch)}
      >
        {FIELD_MATCHES.map((m) => (
          <option key={m} value={m}>
            {MATCH_WORDS[m].label}
          </option>
        ))}
      </Select>
      <span>of these are true</span>
    </div>
  );
}

/** The word between two conditions: "and" or "or". */
function Joiner({ word }: { word: string | null }) {
  if (!word) return null;
  return <span className="text-xs font-semibold text-muted sm:h-10 sm:leading-10">{word}</span>;
}

/** A group of conditions inside a rule, combined its own way. */
function GroupBox({
  label,
  group,
  joiner,
  fields,
  suggestions,
  path,
  problems,
  onChange,
  onRemove,
}: {
  label: string;
  group: FieldGroup;
  joiner: string | null;
  fields: readonly { key: string; label: string }[];
  suggestions: Partial<Record<string, readonly string[]>>;
  path: string;
  problems: ReadonlyMap<string, string>;
  onChange: (g: FieldGroup) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const listProblem = problems.get(`${path}.when`);
  return (
    <>
      <Joiner word={joiner} />
      <div
        role="group"
        aria-label={label}
        className="flex flex-col gap-2 rounded-md border border-border-strong bg-surface p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <MatchPicker
            label={`${label}: all or any of these are true`}
            match={group.op}
            onChange={(op) => onChange({ ...group, op })}
          />
          <IconButton label={`Remove ${label.toLowerCase()}`} icon="close" onClick={onRemove} />
        </div>
        {group.when.map((c, ci) => (
          <ConditionRow
            key={ci}
            label={`${label}, condition ${ci + 1}`}
            condition={c}
            fields={fields}
            suggestions={suggestions[c.field] ?? []}
            path={`${path}.when.${ci}`}
            problems={problems}
            joiner={ci === 0 ? null : MATCH_WORDS[group.op].joiner}
            onChange={(next) =>
              onChange({ ...group, when: group.when.map((x, j) => (j === ci ? next : x)) })
            }
            onRemove={() => onChange({ ...group, when: group.when.filter((_, j) => j !== ci) })}
          />
        ))}
        <Problem id={`${id}-when`} text={listProblem} />
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-describedby={listProblem ? `${id}-when` : undefined}
          disabled={group.when.length >= MAX_CONDITIONS}
          onClick={() =>
            onChange({
              ...group,
              when: [...group.when, { field: "campaign_name", op: "contains", value: "" }],
            })
          }
        >
          Add a condition to the group
        </Button>
      </div>
    </>
  );
}

/** One problem under the control it's about, announced through aria-describedby. */
function Problem({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <span id={id} className="flex items-center gap-1 text-xs text-danger">
      <Icon name="alert" size={14} strokeWidth={2} />
      {text}
    </span>
  );
}

function ConditionRow({
  label,
  condition,
  fields,
  suggestions,
  path,
  problems,
  joiner,
  onChange,
  onRemove,
}: {
  label: string;
  condition: FieldCondition;
  fields: readonly { key: string; label: string }[];
  suggestions: readonly string[];
  path: string;
  problems: ReadonlyMap<string, string>;
  /** The word before it, "and" or "or"; null for the first. */
  joiner: string | null;
  onChange: (c: FieldCondition) => void;
  onRemove: () => void;
}) {
  const id = useId();
  const operand = (name: string) => {
    const problem = problems.get(`${path}.${name}`);
    return {
      id: `${id}-${name}`,
      "aria-invalid": problem ? true : undefined,
      "aria-describedby": problem ? `${id}-${name}-problem` : undefined,
      problem: <Problem id={`${id}-${name}-problem`} text={problem} />,
    };
  };
  const listId = `${id}-suggestions`;
  return (
    <div
      role="group"
      aria-label={label}
      className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start"
    >
      <Joiner word={joiner} />
      <Select
        aria-label={`${label}: field`}
        className="sm:w-44"
        value={condition.field}
        onChange={(e) => onChange(conditionFor(e.target.value, condition.op, condition))}
      >
        {fields.map((f) => (
          <option key={f.key} value={f.key}>
            {f.label}
          </option>
        ))}
      </Select>
      <Select
        aria-label={`${label}: test`}
        className="sm:w-52"
        value={condition.op}
        onChange={(e) =>
          onChange(conditionFor(condition.field, e.target.value as FieldOperator, condition))
        }
      >
        {FIELD_OPERATORS.map((op) => (
          <option key={op} value={op}>
            {OPERATOR_LABELS[op]}
          </option>
        ))}
      </Select>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {"value" in condition ? (
          <>
            <Input
              {...without(operand("value"))}
              aria-label={`${label}: value`}
              list={suggestions.length > 0 ? listId : undefined}
              value={condition.value}
              onChange={(e) => onChange({ ...condition, value: e.target.value })}
            />
            {operand("value").problem}
          </>
        ) : "values" in condition ? (
          <>
            <textarea
              {...without(operand("values"))}
              aria-label={`${label}: values, one per line`}
              rows={3}
              className={cn(selectClass, "h-auto py-2")}
              value={condition.values.join("\n")}
              onChange={(e) =>
                // Kept as typed, blank lines too; the editor drops blank ones before it checks or saves.
                onChange({ ...condition, values: e.target.value.split("\n") })
              }
            />
            <span className="text-xs text-muted">One value per line.</span>
            {operand("values").problem ?? null}
          </>
        ) : condition.op === "has_parts" ? (
          <div className="flex items-center gap-2 text-sm">
            <Input
              {...without(operand("parts"))}
              aria-label={`${label}: number of parts`}
              type="number"
              min={1}
              max={MAX_PART}
              className="w-20"
              value={condition.parts}
              onChange={(e) => onChange({ ...condition, parts: Number(e.target.value) })}
            />
            <span>parts, split on</span>
            <Input
              {...without(operand("delimiter"))}
              aria-label={`${label}: split on`}
              className="w-16 font-mono"
              value={condition.delimiter}
              onChange={(e) => onChange({ ...condition, delimiter: e.target.value })}
            />
            {operand("parts").problem}
            {operand("delimiter").problem}
          </div>
        ) : condition.op === "matches" ? (
          <>
            <Input
              {...without(operand("pattern"))}
              aria-label={`${label}: pattern`}
              className="font-mono"
              spellCheck={false}
              value={condition.pattern}
              onChange={(e) => onChange({ ...condition, pattern: e.target.value })}
            />
            {operand("pattern").problem}
            <span className="text-xs text-muted">A regular expression (RE2), ignoring case.</span>
          </>
        ) : null}
        {suggestions.length > 0 ? (
          <datalist id={listId}>
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        ) : null}
      </div>
      <IconButton
        label={`Remove ${label.toLowerCase()}`}
        icon="close"
        onClick={onRemove}
        className="self-end sm:self-auto"
      />
    </div>
  );
}

/** The operand props without the problem element, for spreading onto a control. */
function without<T extends { problem: unknown }>(p: T): Omit<T, "problem"> {
  const { problem: _problem, ...rest } = p;
  return rest;
}

function OutputEditor({
  legend,
  output,
  allowNone,
  fields,
  whole,
  path,
  problems,
  onChange,
}: {
  legend: string;
  output: FieldOutput | null;
  allowNone: boolean;
  fields: readonly { key: string; label: string }[];
  /** Whether "a field as it is" is offered (ADR 0043). */
  whole: boolean;
  path: string;
  problems: ReadonlyMap<string, string>;
  onChange: (o: FieldOutput | null) => void;
}) {
  const id = useId();
  const kind =
    output === null ? "none" : "value" in output ? "value" : "part" in output ? "part" : "whole";
  const problem = (name: string) => problems.get(`${path}.${name}`);
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-[13px] font-medium">{legend}</legend>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
        <Select
          aria-label={`${legend}: kind`}
          className="sm:w-44"
          value={kind}
          onChange={(e) =>
            onChange(
              e.target.value === "none"
                ? null
                : e.target.value === "value"
                  ? { value: "" }
                  : e.target.value === "whole"
                    ? { field: "campaign_name" }
                    : { field: "campaign_name", delimiter: "_", part: 1 },
            )
          }
        >
          {allowNone ? <option value="none">No value</option> : null}
          <option value="value">This text</option>
          <option value="part">Part of a field</option>
          {whole || kind === "whole" ? <option value="whole">A field as it is</option> : null}
        </Select>
        {output && "value" in output ? (
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Input
              aria-label={`${legend}: text`}
              aria-invalid={problem("value") ? true : undefined}
              aria-describedby={problem("value") ? `${id}-value` : undefined}
              value={output.value}
              onChange={(e) => onChange({ value: e.target.value })}
            />
            <Problem id={`${id}-value`} text={problem("value")} />
          </div>
        ) : output && !("part" in output) ? (
          <Select
            aria-label={`${legend}: field`}
            className="sm:w-44"
            value={output.field}
            onChange={(e) => onChange({ field: e.target.value })}
          >
            {fields.map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </Select>
        ) : output ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>part</span>
            <Input
              aria-label={`${legend}: part number`}
              aria-invalid={problem("part") ? true : undefined}
              aria-describedby={problem("part") ? `${id}-part` : undefined}
              type="number"
              min={1}
              max={MAX_PART}
              className="w-20"
              value={output.part}
              onChange={(e) => onChange({ ...output, part: Number(e.target.value) })}
            />
            <span>of</span>
            <Select
              aria-label={`${legend}: field`}
              className="w-44"
              value={output.field}
              onChange={(e) => onChange({ ...output, field: e.target.value })}
            >
              {fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </Select>
            <span>split on</span>
            <Input
              aria-label={`${legend}: split on`}
              aria-invalid={problem("delimiter") ? true : undefined}
              aria-describedby={problem("delimiter") ? `${id}-delimiter` : undefined}
              className="w-16 font-mono"
              value={output.delimiter}
              onChange={(e) => onChange({ ...output, delimiter: e.target.value })}
            />
            <Problem id={`${id}-part`} text={problem("part")} />
            <Problem id={`${id}-delimiter`} text={problem("delimiter")} />
          </div>
        ) : null}
      </div>
    </fieldset>
  );
}
