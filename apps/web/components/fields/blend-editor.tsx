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
import { useId, useState, useTransition } from "react";
import type { BlendActionResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/blend-actions.ts";
import {
  blendDraftProblems,
  DIRECTION_LABELS,
  draftDefinition,
  draftOf,
  MULTIPLIERS,
  partLabel,
  pickable,
  type BlendDraft,
  type BlendView,
  type PartOption,
} from "../../lib/blends.ts";
import { keyFromLabel } from "../../lib/fields.ts";
import { BLEND_DIRECTIONS, type BlendDefinition, type BlendDirection } from "@backcast/core/blends";

type Save = (draft: {
  key: string;
  label: string;
  direction: BlendDirection;
  definition: BlendDefinition;
}) => Promise<BlendActionResult>;

const SIDES = {
  parts: { legend: "Parts", help: "Added together. Every part counts in the same unit." },
  numerator: { legend: "Numerator", help: "Added together, then divided by the denominator." },
  denominator: { legend: "Denominator", help: "Added together." },
} as const;
type Side = keyof typeof SIDES;

/**
 * Adds or edits a blend (ADR 0042) in a dialog: its name and key, which way is good news, a sum or
 * a ratio, and its parts, each one metric from one of the brand's sources. A side only offers
 * parts of its first part's unit. The server checks the parts against the catalog again before
 * anything is stored, and its refusal shows in the dialog.
 */
export function BlendEditor({
  blend,
  options,
  save,
  trigger,
}: {
  /** Null to add a blend. */
  blend: BlendView | null;
  options: readonly PartOption[];
  save: Save;
  trigger: { label: string; variant: "primary" | "secondary" };
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={blend ? `Edit ${blend.label}` : "New blend"}
      description={
        blend
          ? "A change applies to every date, earlier ones included, and is kept in the change log."
          : "A total your team builds from parts. It always shows each part beside it."
      }
      locked={busy}
      className="w-[min(640px,calc(100vw-32px))]"
      trigger={(open) => (
        <Button
          variant={trigger.variant}
          size={blend ? "sm" : "md"}
          onClick={open}
          aria-haspopup="dialog"
        >
          {trigger.label}
        </Button>
      )}
    >
      {(close) => (
        <EditorForm blend={blend} options={options} save={save} close={close} onBusy={setBusy} />
      )}
    </Modal>
  );
}

/** The dialog's form, mounted each time it opens, so it starts from the blend as saved. */
function EditorForm({
  blend,
  options,
  save,
  close,
  onBusy,
}: {
  blend: BlendView | null;
  options: readonly PartOption[];
  save: Save;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const toast = useToast();
  const [draft, setDraft] = useState<BlendDraft>(() => draftOf(blend));
  const [keyEdited, setKeyEdited] = useState(blend !== null);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const problems = blendDraftProblems(draft, blend === null);
  const shown = touched ? problems : new Map<string, string>();
  const labels = new Map(options.map((o) => [o.key, o.label]));
  for (const p of blend?.parts ?? []) if (!labels.has(p.key)) labels.set(p.key, p.label);
  const change = (next: Partial<BlendDraft>) => setDraft((d) => ({ ...d, ...next }));

  const submit = () => {
    setTouched(true);
    setError(null);
    if (problems.size > 0) return;
    onBusy(true);
    startTransition(async () => {
      let result: BlendActionResult;
      try {
        result = await save({
          key: draft.key,
          label: draft.label.trim(),
          direction: draft.direction,
          definition: draftDefinition(draft),
        });
      } catch {
        result = { error: "The blend wasn't saved. Try again." };
      } finally {
        onBusy(false);
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      toast(blend ? `${draft.label.trim()} saved.` : `${draft.label.trim()} added.`);
      close();
    });
  };

  const sides: Side[] = draft.kind === "sum" ? ["parts"] : ["numerator", "denominator"];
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
          help={blend ? "Set when the blend was added." : "Asked for as blend.<key>."}
          error={shown.get("key")}
        >
          <Input
            id={`${id}-key`}
            className="font-mono"
            value={draft.key}
            readOnly={blend !== null}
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
            onChange={(e) => change({ direction: e.target.value as BlendDirection })}
          >
            {BLEND_DIRECTIONS.map((d) => (
              <option key={d} value={d}>
                {DIRECTION_LABELS[d]}
              </option>
            ))}
          </Select>
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[13px] font-medium">Kind</legend>
          <div className="flex gap-4">
            {(["sum", "ratio"] as const).map((kind) => (
              <label key={kind} className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="radio"
                  name={`${id}-kind`}
                  value={kind}
                  checked={draft.kind === kind}
                  onChange={() => change({ kind })}
                  className="size-5 accent-(--action)"
                />
                {kind === "sum" ? "A sum" : "A ratio"}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {sides.map((side) => (
        <PartsPicker
          key={side}
          id={`${id}-${side}`}
          side={side}
          chosen={draft[side]}
          options={options}
          labels={labels}
          problem={shown.get(side)}
          onChange={(next) => change({ [side]: next })}
        />
      ))}
      {draft.kind === "ratio" ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-multiplier`} className="text-[13px] font-medium">
            Then multiply by
          </label>
          <Select
            id={`${id}-multiplier`}
            value={String(draft.multiplier)}
            onChange={(e) => change({ multiplier: Number(e.target.value) })}
          >
            {MULTIPLIERS.some((m) => m.value === draft.multiplier) ? null : (
              <option value={draft.multiplier}>× {draft.multiplier}</option>
            )}
            {MULTIPLIERS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
        </div>
      ) : null}
      {error || (touched && problems.size > 0) ? (
        <Alert tone="danger" role="alert">
          {error ?? "Fix the marked problems first."}
        </Alert>
      ) : null}
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save blend"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** One side's parts: each with a remove button, then a picker of the parts it can still take. */
function PartsPicker({
  id,
  side,
  chosen,
  options,
  labels,
  problem,
  onChange,
}: {
  id: string;
  side: Side;
  chosen: readonly string[];
  options: readonly PartOption[];
  labels: ReadonlyMap<string, string>;
  problem: string | undefined;
  onChange: (next: string[]) => void;
}) {
  const left = pickable(options, chosen);
  const [pick, setPick] = useState("");
  const value = left.some((o) => o.key === pick) ? pick : (left[0]?.key ?? "");
  const sources = [...new Set(left.map((o) => o.source))];
  const { legend, help } = SIDES[side];
  return (
    <fieldset
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      aria-describedby={problem ? `${id}-error` : `${id}-help`}
    >
      <legend className="px-1 text-[13px] font-medium">{legend}</legend>
      <p id={`${id}-help`} className="text-xs text-muted">
        {help}
      </p>
      {chosen.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {chosen.map((key) => (
            <li
              key={key}
              className="flex min-h-10 items-center justify-between gap-2 rounded-md bg-sunken pl-3"
            >
              <span className="min-w-0 text-sm break-words">{partLabel(key, labels)}</span>
              <button
                type="button"
                aria-label={`Remove ${partLabel(key, labels)}`}
                onClick={() => onChange(chosen.filter((k) => k !== key))}
                className="flex size-10 shrink-0 items-center justify-center rounded-md hover:bg-ghost-hover"
              >
                <Icon name="close" size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {problem ? (
        <span id={`${id}-error`} className="flex items-center gap-1 text-xs text-danger">
          <Icon name="alert" size={14} strokeWidth={2} />
          {problem}
        </span>
      ) : null}
      {left.length > 0 ? (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label htmlFor={`${id}-pick`} className="text-xs text-text-2">
              {legend}: add a part
            </label>
            <Select id={`${id}-pick`} value={value} onChange={(e) => setPick(e.target.value)}>
              {sources.map((source) => (
                <optgroup key={source} label={source}>
                  {left
                    .filter((o) => o.source === source)
                    .map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.metric} · {o.source}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Select>
          </div>
          <Button
            variant="secondary"
            disabled={value === ""}
            onClick={() => {
              if (value) onChange([...chosen, value]);
            }}
          >
            Add part
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted">
          {options.length === 0
            ? "This brand has no sources in reports yet."
            : "Every part of this unit is in already."}
        </p>
      )}
    </fieldset>
  );
}
