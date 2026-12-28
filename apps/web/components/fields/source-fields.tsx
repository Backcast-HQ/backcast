"use client";

import {
  Alert,
  Badge,
  Button,
  Confirm,
  Field,
  Input,
  Modal,
  Select,
  useSwapFocus,
  useToast,
} from "@backcast/ui";
import { useEffect, useId, useState, useTransition } from "react";
import type {
  SavePickResult,
  SourceCatalogView,
  SourceFieldActionResult,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/source-field-actions.ts";
import {
  filterFields,
  type CatalogField,
  type SourceCardView,
  type SourcePickView,
} from "../../lib/source-fields.ts";

type Load = () => Promise<SourceCatalogView | { error: string }>;
type Save = (draft: {
  provider: string;
  fieldIds: string[];
  connectionIds: string[];
}) => Promise<SavePickResult>;

/** The most fields one pick lands together (ADR 0044, settled at acceptance, item 2). */
const MAX_TOGETHER = 4;

/**
 * Pause or resume a pick, or remove it while nothing reads it (ADR 0044, Decision 10). Removing
 * deletes its rows, so it asks first; the server refuses it, naming the readers, when something
 * reads it.
 */
export function PickActions({
  pick,
  pause,
  remove,
}: {
  pick: SourcePickView;
  pause: (paused: boolean) => Promise<SourceFieldActionResult>;
  /** Absent for a session that can't remove. */
  remove?: () => Promise<SourceFieldActionResult>;
}) {
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const confirm = useSwapFocus(confirming);
  const [error, setError] = useState<string | null>(null);
  const run = (fn: () => Promise<SourceFieldActionResult>, done: string) =>
    startTransition(async () => {
      setError(null);
      let result: SourceFieldActionResult;
      try {
        result = await fn();
      } catch {
        result = { error: "That didn't go through. Try again." };
      }
      if (result.error) return setError(result.error);
      setConfirming(false);
      toast(done);
    });
  const paused = pick.status === "paused";
  return (
    <div className="flex flex-col gap-2">
      {confirming ? (
        <Confirm
          ref={confirm.panel}
          className="text-text-2"
          question={`Remove ${pick.label} and delete its rows? A report can't read it again until it's picked and backfilled again.`}
        >
          <Button
            variant="danger"
            size="sm"
            pending={pending}
            onClick={() => remove && run(remove, `${pick.label} removed.`)}
          >
            Remove
          </Button>
          <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </Confirm>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            pending={pending}
            onClick={() =>
              run(() => pause(!paused), paused ? `${pick.label} resumed.` : `${pick.label} paused.`)
            }
          >
            {paused ? "Resume" : "Pause"}
            <span className="sr-only"> {pick.label}</span>
          </Button>
          {remove ? (
            <Button
              ref={confirm.opener}
              variant="ghost"
              size="sm"
              pending={pending}
              onClick={() => setConfirming(true)}
            >
              Remove<span className="sr-only"> {pick.label}</span>
            </Button>
          ) : null}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * "Add fields" for one source (ADR 0044, Decision 11): its catalog, read through each of its
 * accounts' logins when opened, searchable and grouped by the platform's own groups. Standard
 * fields say they're already in Backcast; fields that can't be offered are grayed with the reason.
 * Picked dimensions of one family can land together, as one combination. "Pick on every account"
 * is on by default when the brand has several accounts of the source offering the field. A
 * full-screen sheet on a phone, a dialog from `sm` up.
 */
export function AddFields({
  source,
  load,
  save,
}: {
  source: Pick<SourceCardView, "provider" | "name" | "connections">;
  load: Load;
  save: Save;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={`Add ${source.name} fields`}
      description="Each field you pick lands for this brand, with its last year, and reads like any of the source's own."
      locked={busy}
      className="h-dvh w-screen rounded-none sm:h-auto sm:w-[min(640px,calc(100vw-32px))] sm:rounded-lg"
      trigger={(open) => (
        <Button variant="secondary" size="sm" onClick={open} aria-haspopup="dialog">
          Add fields<span className="sr-only"> from {source.name}</span>
        </Button>
      )}
    >
      {(close) => <Picker source={source} load={load} save={save} close={close} onBusy={setBusy} />}
    </Modal>
  );
}

function Picker({
  source,
  load,
  save,
  close,
  onBusy,
}: {
  source: Pick<SourceCardView, "provider" | "name" | "connections">;
  load: Load;
  save: Save;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const toast = useToast();
  const [catalog, setCatalog] = useState<SourceCatalogView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [together, setTogether] = useState(false);
  const [everyAccount, setEveryAccount] = useState(true);
  const [account, setAccount] = useState(source.connections[0]?.id ?? "");
  const [refused, setRefused] = useState<{ connection: string; reason: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    load()
      .then((r) => {
        if (!live) return;
        if ("error" in r) setLoadError(r.error);
        else setCatalog(r);
      })
      .catch(() => live && setLoadError("The catalog couldn't be read. Try again."));
    return () => {
      live = false;
    };
  }, [load]);

  const fields = catalog?.fields ?? [];
  const picked = chosen.flatMap((c) => fields.filter((f) => f.id === c));
  const dimensions = picked.filter((f) => f.kind === "dimension");
  const canCombine =
    dimensions.length >= 2 &&
    dimensions.length === picked.length &&
    picked.length <= MAX_TOGETHER &&
    new Set(dimensions.map((f) => f.family)).size === 1;
  const several = source.connections.length > 1;
  const shown = filterFields(fields, query);
  const groups = [...new Set(shown.map((f) => f.group))];

  const toggle = (field: CatalogField) =>
    setChosen((now) =>
      now.includes(field.id) ? now.filter((c) => c !== field.id) : [...now, field.id],
    );

  const submit = () => {
    setError(null);
    setRefused([]);
    if (picked.length === 0) return setError("Pick a field first.");
    // One pick of the combination, or one per field.
    const groupsToSave = canCombine && together ? [picked] : picked.map((f) => [f]);
    onBusy(true);
    startTransition(async () => {
      const missed: { connection: string; reason: string }[] = [];
      let saved = 0;
      try {
        for (const group of groupsToSave) {
          const offering = intersect(group.map((f) => f.connections));
          const connectionIds = several && !everyAccount ? [account] : offering;
          if (connectionIds.length === 0) {
            missed.push({
              connection: source.name,
              reason: `No one account offers ${group.map((f) => f.label).join(" and ")}.`,
            });
            continue;
          }
          const result = await save({
            provider: source.provider,
            fieldIds: group.map((f) => f.id),
            connectionIds,
          });
          saved += result.saved ?? 0;
          missed.push(...(result.refused ?? []));
          if (result.error && !result.refused) {
            missed.push({ connection: source.name, reason: result.error });
          }
        }
      } catch {
        missed.push({ connection: source.name, reason: "That didn't go through. Try again." });
      } finally {
        onBusy(false);
      }
      if (saved > 0)
        toast(
          saved === 1
            ? "Field added. It backfills its last year now."
            : `${saved} picks added. They backfill their last year now.`,
        );
      if (missed.length > 0) return setRefused(missed);
      close();
    });
  };

  if (loadError) {
    return (
      <div className="flex flex-col gap-4">
        <Alert tone="warning">{loadError}</Alert>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={close}>
            Close
          </Button>
        </div>
      </div>
    );
  }
  if (!catalog) {
    return (
      <p role="status" className="text-sm text-text-2">
        Reading {source.name}&apos;s catalog…
      </p>
    );
  }
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {catalog.connections
        .filter((c) => c.error)
        .map((c) => (
          <Alert key={c.id} tone="warning">
            {c.name}: {c.error}
          </Alert>
        ))}
      <Field id={`${id}-search`} label="Search fields">
        <Input
          id={`${id}-search`}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Form, segment, device…"
          autoComplete="off"
        />
      </Field>
      <div className="flex flex-col gap-4" aria-live="polite">
        {shown.length === 0 ? (
          <p className="text-sm text-muted">No field matches “{query}”.</p>
        ) : (
          groups.map((group) => (
            <fieldset key={group} className="flex flex-col gap-1">
              <legend className="mb-1 text-xs font-semibold tracking-wide text-muted uppercase">
                {group}
              </legend>
              {shown
                .filter((f) => f.group === group)
                .map((f) => (
                  <FieldRow
                    key={f.id}
                    field={f}
                    checked={chosen.includes(f.id)}
                    onToggle={() => toggle(f)}
                  />
                ))}
            </fieldset>
          ))
        )}
      </div>
      {canCombine ? (
        <CheckRow
          id={`${id}-together`}
          checked={together}
          onChange={setTogether}
          label="Land these together"
          help="One row per combination of their values, so a rule or custom metric can read them side by side."
        />
      ) : null}
      {several ? (
        <>
          <CheckRow
            id={`${id}-every`}
            checked={everyAccount}
            onChange={setEveryAccount}
            label="Pick on every account"
            help={`Each of the brand's ${source.name} accounts that offers it. They stay one source.`}
          />
          {everyAccount ? null : (
            <Field id={`${id}-account`} label="Account">
              <Select
                id={`${id}-account`}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              >
                {source.connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </>
      ) : null}
      {refused.length > 0 ? (
        <Alert tone="warning" role="alert">
          <p className="font-medium">Some weren&apos;t added:</p>
          <ul className="mt-1 list-disc pl-5">
            {refused.map((r, i) => (
              <li key={i}>
                {r.connection}: {r.reason}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="sticky -bottom-5 -mx-5 -mb-5 flex justify-end gap-2 border-t border-border bg-surface px-5 py-3">
        <Button type="button" variant="secondary" onClick={close} pending={pending}>
          {refused.length > 0 ? "Close" : "Cancel"}
        </Button>
        <Button type="submit" disabled={picked.length === 0} pending={pending}>
          {pending
            ? "Adding…"
            : picked.length <= 1
              ? "Add field"
              : canCombine && together
                ? "Add together"
                : `Add ${picked.length} fields`}
        </Button>
      </div>
    </form>
  );
}

/** One catalog field: a 44px checkbox on a phone, its label, and why it can't be picked if so. */
function FieldRow({
  field,
  checked,
  onToggle,
}: {
  field: CatalogField;
  checked: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  const disabled = field.problem !== null;
  return (
    <div className="flex items-start gap-2">
      <span className="flex size-11 shrink-0 items-center justify-center sm:size-8">
        <input
          id={id}
          type="checkbox"
          className="size-6 accent-(--action) sm:size-4"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          aria-describedby={`${id}-about`}
        />
      </span>
      <label
        htmlFor={id}
        className={`flex min-h-11 min-w-0 flex-1 flex-col justify-center py-1 sm:min-h-8 ${disabled ? "text-muted" : ""}`}
      >
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
          {field.label}
          <Badge>{field.kind === "metric" ? "Metric" : "Dimension"}</Badge>
        </span>
        <span id={`${id}-about`} className="text-xs break-words text-muted">
          {field.standard
            ? "Already in Backcast."
            : (field.problem ?? field.description ?? field.id)}
        </span>
      </label>
    </div>
  );
}

function CheckRow({
  id,
  checked,
  onChange,
  label,
  help,
}: {
  id: string;
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
  help: string;
}) {
  return (
    <div className="flex items-start gap-2">
      <span className="flex size-11 shrink-0 items-center justify-center sm:size-8">
        <input
          id={id}
          type="checkbox"
          className="size-6 accent-(--action) sm:size-4"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-describedby={`${id}-help`}
        />
      </span>
      <label htmlFor={id} className="flex min-h-11 flex-col justify-center py-1 sm:min-h-8">
        <span className="text-sm font-medium">{label}</span>
        <span id={`${id}-help`} className="text-xs text-muted">
          {help}
        </span>
      </label>
    </div>
  );
}

function intersect(lists: readonly (readonly string[])[]): string[] {
  const [first = [], ...rest] = lists;
  return first.filter((x) => rest.every((l) => l.includes(x)));
}
