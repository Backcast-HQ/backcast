"use client";

import {
  Alert,
  Button,
  Field,
  focusProblemNext,
  Input,
  Modal,
  ModalButtons,
  Select,
  useToast,
} from "@backcast/ui";
import type { LookupFallback } from "@backcast/core/lookups";
import { useId, useState, useTransition } from "react";
import type { LookupActionResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/lookup-actions.ts";
import { keyFromLabel } from "../../lib/fields.ts";
import type { LookupSourceOption } from "../../lib/lookups.ts";
import { FallbackPicker } from "./lookup-fallback.tsx";

type Add = (draft: {
  key: string;
  label: string;
  source: string;
  dimension: string;
  fallback: LookupFallback;
}) => Promise<LookupActionResult>;

/**
 * Makes a lookup (ADR 0043, Decision 7): pick a source, then one of its dimensions, then name it.
 * The key is suggested from the name, and values with no name keep their raw value at first.
 * Entries are added on the lookup's own card once it's made.
 */
export function LookupNew({
  sources,
  taken,
  add,
  copyOf,
}: {
  sources: readonly LookupSourceOption[];
  /** Keys the brand's fields and lookups already have. */
  taken: readonly string[];
  add: Add;
  /**
   * To copy a lookup to another source (ADR 0043, Decision 2): its own, which the dialog starts
   * from. The copy takes its entries and is independent from then on.
   */
  copyOf?: CopyOf;
}) {
  const [busy, setBusy] = useState(false);
  const offered = copyOf ? sources.filter((s) => s.source !== copyOf.source) : sources;
  if (offered.length === 0) return null;
  return (
    <Modal
      title={copyOf ? `Copy ${copyOf.label} to another source` : "New lookup"}
      description={
        copyOf
          ? "A new lookup on another source's dimension, with the same entries. Later edits to one don't change the other."
          : "Names the raw values of one source's dimension, such as campaign ids, for every report."
      }
      locked={busy}
      className="w-[min(560px,calc(100vw-32px))]"
      trigger={(open) => (
        <Button
          variant={copyOf ? "secondary" : "primary"}
          size={copyOf ? "sm" : "md"}
          onClick={open}
          aria-haspopup="dialog"
        >
          {copyOf ? "Copy to another source" : "New lookup"}
        </Button>
      )}
    >
      {(close) => (
        <NewForm
          sources={offered}
          taken={taken}
          add={add}
          close={close}
          onBusy={setBusy}
          copyOf={copyOf}
        />
      )}
    </Modal>
  );
}

interface CopyOf {
  source: string;
  dimension: string;
  label: string;
  key: string;
  fallback: LookupFallback;
}

function NewForm({
  sources,
  taken,
  add,
  close,
  onBusy,
  copyOf,
}: {
  sources: readonly LookupSourceOption[];
  taken: readonly string[];
  add: Add;
  close: () => void;
  onBusy: (busy: boolean) => void;
  copyOf: CopyOf | undefined;
}) {
  const id = useId();
  const toast = useToast();
  const [source, setSource] = useState(sources[0]?.source ?? "");
  const dimensions = sources.find((s) => s.source === source)?.dimensions ?? [];
  // A copy keeps its dimension where the other source has it.
  const sameDimension = (list: typeof dimensions) =>
    copyOf && list.some((d) => d.key === copyOf.dimension) ? copyOf.dimension : list[0]?.key;
  const [dimension, setDimension] = useState(sameDimension(dimensions) ?? "");
  const [label, setLabel] = useState(copyOf?.label ?? "");
  const [key, setKey] = useState(copyOf ? copyKey(copyOf.key, sources[0]?.source ?? "") : "");
  const [keyEdited, setKeyEdited] = useState(false);
  const [fallback, setFallback] = useState<LookupFallback>(copyOf?.fallback ?? { kind: "raw" });
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const problems = new Map<string, string>();
  if (label.trim() === "") problems.set("label", "Give it a name.");
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) {
    problems.set("key", "Lowercase letters, digits and _, starting with a letter.");
  } else if (taken.includes(key)) problems.set("key", "A field or lookup already has this key.");
  if (fallback.kind === "fixed" && fallback.value.trim() === "") {
    problems.set("fallback", "Give the name values with no entry get.");
  }
  const shown = touched ? problems : new Map<string, string>();

  const submit = () => {
    setTouched(true);
    setError(null);
    if (problems.size > 0) return;
    onBusy(true);
    startTransition(async () => {
      let result: LookupActionResult;
      try {
        result = await add({ key, label: label.trim(), source, dimension, fallback });
      } catch {
        result = { error: "The lookup wasn't made. Try again." };
      } finally {
        onBusy(false);
      }
      if (result.error) return setError(result.error);
      toast(
        copyOf
          ? `${label.trim()} copied with its entries.`
          : `${label.trim()} added. Add its entries on its card.`,
      );
      close();
    });
  };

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
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-source`} className="text-[13px] font-medium">
            Source
          </label>
          <Select
            id={`${id}-source`}
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              const next = sources.find((s) => s.source === e.target.value);
              setDimension(sameDimension(next?.dimensions ?? []) ?? "");
              if (copyOf && !keyEdited) setKey(copyKey(copyOf.key, e.target.value));
            }}
          >
            {sources.map((s) => (
              <option key={s.source} value={s.source}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-dimension`} className="text-[13px] font-medium">
            Dimension
          </label>
          <Select
            id={`${id}-dimension`}
            value={dimension}
            onChange={(e) => setDimension(e.target.value)}
          >
            {dimensions.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-label`} label="Name" error={shown.get("label")}>
          <Input
            id={`${id}-label`}
            value={label}
            placeholder="Form name"
            aria-invalid={shown.has("label") || undefined}
            aria-describedby={shown.has("label") ? `${id}-label-error` : undefined}
            onChange={(e) => {
              setLabel(e.target.value);
              // A copy keeps the key it was given from the source; a new lookup takes it from its name.
              if (!keyEdited && !copyOf) setKey(keyFromLabel(e.target.value));
            }}
          />
        </Field>
        <Field
          id={`${id}-key`}
          label="Key"
          help="What reports and the API group by. Set once."
          error={shown.get("key")}
        >
          <Input
            id={`${id}-key`}
            className="font-mono"
            value={key}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={shown.has("key") || undefined}
            aria-describedby={shown.has("key") ? `${id}-key-error` : `${id}-key-help`}
            onChange={(e) => {
              setKeyEdited(true);
              setKey(e.target.value);
            }}
          />
        </Field>
      </div>
      <FallbackPicker
        id={`${id}-fallback`}
        value={fallback}
        onChange={setFallback}
        error={shown.get("fallback")}
      />
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" pending={pending}>
          {copyOf ? "Copy lookup" : "Make lookup"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** A copy's suggested key: the lookup's own, then the source's, as a key allows (`form_name_ga4`). */
function copyKey(key: string, source: string): string {
  return `${key}_${source.replace(/[^a-z0-9]+/g, "_")}`.slice(0, 64).replace(/_+$/, "");
}
