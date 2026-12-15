"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons, Select, useToast } from "@backcast/ui";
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
}: {
  sources: readonly LookupSourceOption[];
  /** Keys the brand's fields and lookups already have. */
  taken: readonly string[];
  add: Add;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title="New lookup"
      description="Names the raw values of one source's dimension, such as campaign ids, for every report."
      locked={busy}
      className="w-[min(560px,calc(100vw-32px))]"
      trigger={(open) => (
        <Button variant="primary" onClick={open} aria-haspopup="dialog">
          New lookup
        </Button>
      )}
    >
      {(close) => (
        <NewForm sources={sources} taken={taken} add={add} close={close} onBusy={setBusy} />
      )}
    </Modal>
  );
}

function NewForm({
  sources,
  taken,
  add,
  close,
  onBusy,
}: {
  sources: readonly LookupSourceOption[];
  taken: readonly string[];
  add: Add;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const toast = useToast();
  const [source, setSource] = useState(sources[0]?.source ?? "");
  const dimensions = sources.find((s) => s.source === source)?.dimensions ?? [];
  const [dimension, setDimension] = useState(dimensions[0]?.key ?? "");
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
  const [keyEdited, setKeyEdited] = useState(false);
  const [fallback, setFallback] = useState<LookupFallback>({ kind: "raw" });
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
      toast(`${label.trim()} added. Add its entries on its card.`);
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
              setDimension(next?.dimensions[0]?.key ?? "");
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
              if (!keyEdited) setKey(keyFromLabel(e.target.value));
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
        <Button type="submit" disabled={pending}>
          Make lookup
        </Button>
      </ModalButtons>
    </form>
  );
}
