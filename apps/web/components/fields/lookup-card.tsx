"use client";

import {
  Alert,
  Badge,
  Button,
  Card,
  cn,
  Confirm,
  focusProblemNext,
  Icon,
  Input,
  useSwapFocus,
  useToast,
} from "@backcast/ui";
import {
  LookupKey,
  matchKey,
  type LookupEdit,
  type LookupEntry,
  type LookupFallback,
} from "@backcast/core/lookups";
import { useId, useRef, useState, useTransition } from "react";
import {
  archiveLookup,
  copyLookup,
  overrideLookupTemplate,
  removeLookup,
  resetLookupToTemplate,
  saveLookup,
  shareLookup,
  undoLookupChange,
  type LookupActionResult,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/lookup-actions.ts";
import {
  csvName,
  entriesCsv,
  entryCount,
  entryProblems,
  FALLBACK_LABELS,
  MAX_IMPORT_BYTES,
  previewImport,
  REFUSAL_TEXT,
  type ImportPreview,
  type LookupDraftProps,
  type LookupSourceOption,
  type LookupView,
} from "../../lib/lookups.ts";
import { flagRuns, flagWords } from "../../lib/assistant/chat.ts";
import { FallbackPicker } from "./lookup-fallback.tsx";
import { LookupNew } from "./lookup-new.tsx";
import { LookupUnnamed } from "./lookup-unnamed.tsx";
import type { ActionResult } from "../../lib/action-result.ts";

/** Rows shown at a time; "Show more" adds as many again. */
const PAGE = 100;

interface Row extends LookupEntry {
  /** A stable id for the row while it's edited. */
  rid: number;
}

/**
 * One lookup (ADR 0043, Decision 7): the values of one source's dimension and the names reports
 * show for them. Owners and admins edit it as a draft, saved whole, so a report never reads a
 * half-typed list: its name, what a value with no entry shows as, and its entries, typed, pasted
 * from a spreadsheet or imported from a CSV file after a preview. Anyone can download the list.
 * Archive hides it from pickers and keeps it answering; Delete is for a lookup no field reads.
 *
 * With an AI draft (ADR 0037) it opens in draft mode: who drafted it and why, the drafted names
 * marked in the list, and **Accept** and **Discard draft** in place of Save and Discard. A new
 * lookup's draft is a card of its own, with its key to change and nothing else to do until it's
 * accepted. A drafted name with a number the check couldn't trace keeps Accept off until it's
 * changed or the person ticks that they checked it.
 */
export function LookupCard({
  lookup,
  editable,
  target,
  currency,
  locale,
  sources,
  taken,
  draft,
}: {
  lookup: LookupView;
  editable: boolean;
  target: { slug: string; brandId: string };
  /** For the values without a name: the brand's currency and the reader's language. */
  currency: string;
  locale: string | undefined;
  /** For Copy to another source: the sources a lookup can name, and the keys already taken. */
  sources: readonly LookupSourceOption[];
  taken: readonly string[];
  /** The person's open AI draft for this lookup, or of it when it's new. */
  draft?: LookupDraftProps & {
    accept: (
      state: LookupEdit & { key?: string; entries: LookupEntry[] },
    ) => Promise<LookupActionResult>;
    discard: () => Promise<ActionResult>;
  };
}) {
  const id = useId();
  const toast = useToast();
  const next = useRef(0);
  const rowsOf = (entries: readonly LookupEntry[]): Row[] =>
    entries.map((e) => ({ ...e, rid: next.current++ }));
  const [label, setLabel] = useState(lookup.label);
  const [fallback, setFallback] = useState<LookupFallback>(lookup.fallback);
  const [rows, setRows] = useState<Row[]>(() => rowsOf(draft?.entries ?? lookup.entries));
  // Draft mode, until the draft is discarded; a new lookup's card then goes.
  const [drafting, setDrafting] = useState(draft !== undefined);
  const [gone, setGone] = useState(false);
  const [key, setKey] = useState(lookup.key);
  const [vouched, setVouched] = useState(false);
  const active = drafting ? draft : undefined;
  const isNew = active?.mode === "new";
  const [imported, setImported] = useState(false);
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const confirm = useSwapFocus(confirming);
  const card = useRef<HTMLDivElement>(null);
  const [pending, startTransition] = useTransition();
  // A workspace lookup the brand inherits is read here; it's changed by a copy for the brand.
  const own = !lookup.template;
  const editing = editable && own && !lookup.archived;

  const entries = rows.map(({ key, value }) => ({ key, value }));
  const changed =
    label !== lookup.label ||
    JSON.stringify(fallback) !== JSON.stringify(lookup.fallback) ||
    entries.length !== lookup.entries.length ||
    entries.some(
      (e, i) => e.key !== lookup.entries[i]?.key || e.value !== lookup.entries[i]?.value,
    );
  const problems = entryProblems(entries);
  const labelProblem = label.trim() === "" ? "Give it a name." : null;
  const fallbackProblem =
    fallback.kind === "fixed" && fallback.value.trim() === ""
      ? "Give the name values with no entry get."
      : null;
  const keyChecked = LookupKey.safeParse(key);
  const keyProblem = !isNew
    ? null
    : !keyChecked.success
      ? `Key: ${keyChecked.error.issues[0]?.message ?? "invalid"}.`
      : taken.includes(key)
        ? `There's already a field or lookup called ${key}.`
        : null;
  const blocked =
    problems.size > 0 || labelProblem !== null || fallbackProblem !== null || keyProblem !== null;
  // Drafted names, and a new lookup's name, with a number the check couldn't trace, while left as
  // drafted: Accept waits for a change or a tick.
  const drafted = new Set(active?.added ?? []);
  const flaggedNames = new Map(active?.flaggedNames ?? []);
  const stillFlagged = [
    ...rows.filter((r) => flaggedNames.get(matchKey(r.key)) === r.value).map((r) => r.value),
    ...(active?.labelFlagged && label === lookup.label ? [label] : []),
  ];
  const unvouched = stillFlagged.length > 0 && !vouched;

  const needle = filter.trim().toLowerCase();
  const matching = rows
    .map((r, i) => ({ r, i }))
    .filter(
      ({ r }) =>
        needle === "" ||
        r.key.toLowerCase().includes(needle) ||
        r.value.toLowerCase().includes(needle),
    );
  const shown = matching.slice(0, limit);

  const setRow = (rid: number, patch: Partial<LookupEntry>) =>
    setRows((rs) => rs.map((r) => (r.rid === rid ? { ...r, ...patch } : r)));
  const discard = () => {
    setLabel(lookup.label);
    setFallback(lookup.fallback);
    setRows(rowsOf(lookup.entries));
    setImported(false);
    setTouched(false);
    setError(null);
  };
  const save = () => {
    setTouched(true);
    setError(null);
    if (blocked) return focusProblemNext(card.current);
    startTransition(async () => {
      const result = await saveLookup(target.slug, target.brandId, lookup.id, {
        label: label.trim(),
        fallback,
        entries: entries.map((e) => ({ key: e.key.trim(), value: e.value.trim() })),
        imported,
      }).catch(() => ({ error: "The lookup wasn't saved. Try again." }));
      if (result.error) return setError(result.error);
      setImported(false);
      setTouched(false);
      toast(`${label.trim()} saved.`);
    });
  };
  const accept = () => {
    setTouched(true);
    setError(null);
    if (!active) return;
    if (blocked || unvouched) return focusProblemNext(card.current);
    startTransition(async () => {
      const result = await active
        .accept({
          ...(isNew ? { key } : {}),
          label: label.trim(),
          fallback,
          entries: entries.map((e) => ({ key: e.key.trim(), value: e.value.trim() })),
        })
        .catch(() => ({ error: "The draft wasn't accepted. Try again." }));
      if (result.error) return setError(result.error);
      toast(`${label.trim()} accepted and ${isNew ? "made" : "saved"}.`);
    });
  };
  const discardDraft = () => {
    setError(null);
    if (!active) return;
    startTransition(async () => {
      const result = await active.discard().catch(() => ({ error: "It wasn't discarded." }));
      if (result.error) return setError(result.error);
      toast("Draft discarded.");
      if (isNew) return setGone(true);
      setDrafting(false);
      discard();
    });
  };
  const setArchived = (archived: boolean) => {
    setError(null);
    startTransition(async () => {
      const result = await archiveLookup(target.slug, target.brandId, lookup.id, archived);
      if (result.error) setError(result.error);
      else toast(archived ? `${lookup.label} is archived.` : `${lookup.label} is back.`);
    });
  };
  /** Runs one action on the lookup, and says so in a toast when it's done. */
  const run = (action: () => Promise<LookupActionResult>, done: string) => {
    setError(null);
    startTransition(async () => {
      const result = await action().catch(() => ({ error: "That didn't work. Try again." }));
      if (result.error) setError(result.error);
      else toast(done);
    });
  };
  const { slug, brandId } = target;
  const remove = () =>
    run(() => removeLookup(slug, brandId, lookup.id), `${lookup.label} is deleted.`);
  const download = () => {
    const blob = new Blob([entriesCsv(lookup.entries, lookup.dimensionLabel)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = csvName(lookup.key);
    a.click();
    URL.revokeObjectURL(url);
  };

  const headingId = `lookup-${lookup.key}`;
  if (gone) return null;
  return (
    <Card
      ref={card}
      aria-labelledby={headingId}
      className={cn("flex flex-col gap-4 p-4 sm:p-5", lookup.archived && "bg-sunken")}
      role="region"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={headingId} className="font-display text-base font-semibold">
              {lookup.label}
            </h3>
            <Badge tone="info">Lookup</Badge>
            {lookup.template ? <Badge>Workspace lookup</Badge> : null}
            {lookup.overridesTemplate ? <Badge>Changed for this brand</Badge> : null}
            {lookup.archived ? <Badge>Archived</Badge> : null}
            {active ? <Badge tone="warning">AI draft</Badge> : null}
          </div>
          <code className="text-xs break-all text-muted">{lookup.key}</code>
          <p className="text-sm text-text-2">
            {lookup.dimensionLabel} values from {lookup.sourceName} ·{" "}
            {entryCount(lookup.entries.length)}
            {lookup.hiddenEntries > 0
              ? `, and ${lookup.hiddenEntries} for values this brand doesn't have`
              : ""}{" "}
            · Values with no name: {fallbackText(lookup.fallback)}
          </p>
        </div>
        <div className={cn("flex flex-wrap items-center gap-2", isNew && "hidden")}>
          <Button
            variant="secondary"
            size="sm"
            onClick={download}
            disabled={lookup.entries.length === 0}
          >
            Download CSV
          </Button>
          {editing ? (
            <>
              <LookupNew
                sources={sources}
                taken={taken}
                copyOf={lookup}
                add={(draft) => copyLookup(slug, brandId, lookup.id, draft)}
              />
              {lookup.overridesTemplate ? null : (
                <Button
                  variant="secondary"
                  size="sm"
                  pending={pending}
                  onClick={() =>
                    run(
                      () => shareLookup(slug, brandId, lookup.id),
                      `${lookup.label} is now a workspace lookup for every brand with ${lookup.sourceName}.`,
                    )
                  }
                >
                  Save as template
                </Button>
              )}
            </>
          ) : null}
          {editable && own ? (
            <Button
              variant="secondary"
              size="sm"
              pending={pending}
              onClick={() => setArchived(!lookup.archived)}
            >
              {lookup.archived ? "Restore" : "Archive"}
            </Button>
          ) : null}
          {editable && lookup.template ? (
            <Button
              variant="secondary"
              size="sm"
              pending={pending}
              onClick={() =>
                run(
                  () => overrideLookupTemplate(slug, brandId, lookup.id),
                  `${lookup.label} is now this brand's own to change.`,
                )
              }
            >
              Change for this brand
            </Button>
          ) : null}
        </div>
      </div>

      {active ? <DraftBanner draft={active} /> : null}

      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}

      {editing ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {isNew ? (
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label htmlFor={`${id}-key`} className="text-[13px] font-medium">
                Key
              </label>
              <Input
                id={`${id}-key`}
                className="font-mono"
                value={key}
                maxLength={63}
                spellCheck={false}
                autoCapitalize="none"
                aria-invalid={(touched && keyProblem !== null) || undefined}
                aria-describedby={`${id}-key-hint`}
                onChange={(e) => setKey(e.target.value)}
              />
              <span id={`${id}-key-hint`} className="text-xs text-muted">
                {touched && keyProblem ? (
                  <span className="text-danger">{keyProblem}</span>
                ) : (
                  "What reports, fields and the API group by. It can't change once it's made."
                )}
              </span>
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-label`} className="text-[13px] font-medium">
              Name
            </label>
            <Input
              id={`${id}-label`}
              value={label}
              maxLength={100}
              aria-invalid={(touched && labelProblem !== null) || undefined}
              onChange={(e) => setLabel(e.target.value)}
            />
            {touched && labelProblem ? (
              <span className="text-xs text-danger">{labelProblem}</span>
            ) : null}
          </div>
          <FallbackPicker
            id={`${id}-fallback`}
            value={fallback}
            onChange={setFallback}
            error={touched ? (fallbackProblem ?? undefined) : undefined}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative sm:w-72">
            <label htmlFor={`${id}-filter`} className="sr-only">
              Find a value or a name
            </label>
            <Icon
              name="filter"
              size={16}
              className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
            />
            <Input
              id={`${id}-filter`}
              type="search"
              className="pl-9"
              placeholder="Find a value or a name"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setLimit(PAGE);
              }}
            />
          </div>
          {editing ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setRows((rs) => [...rs, { key: "", value: "", rid: next.current++ }]);
                setFilter("");
                setLimit(rows.length + 1);
              }}
            >
              Add a value
            </Button>
          ) : null}
        </div>

        {rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border-strong px-4 py-5 text-center text-sm text-muted">
            {editing
              ? `No entries yet. Add a value, or paste two columns from a spreadsheet: the ${lookup.dimensionLabel.toLowerCase()}, then its name.`
              : "No entries yet."}
          </p>
        ) : (
          <div
            className="max-h-[28rem] overflow-auto rounded-lg border border-border"
            role="region"
            aria-label={`${lookup.label} entries`}
            tabIndex={0}
          >
            <table className="w-full text-sm">
              <caption className="sr-only">
                Each {lookup.dimensionLabel} and the name reports show for it
              </caption>
              <thead className="sticky top-0 bg-surface text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    {lookup.dimensionLabel}
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Name
                  </th>
                  {editing ? (
                    <th scope="col" className="w-12 px-2 py-2">
                      <span className="sr-only">Remove</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {shown.map(({ r, i }) => {
                  const problem = touched ? problems.get(i) : undefined;
                  return (
                    <tr key={r.rid} className="border-t border-border align-top">
                      {editing ? (
                        <>
                          <td className="px-2 py-1.5">
                            <Input
                              aria-label={`${lookup.dimensionLabel}, row ${i + 1}`}
                              className="font-mono"
                              value={r.key}
                              spellCheck={false}
                              autoCapitalize="none"
                              aria-invalid={problem ? true : undefined}
                              aria-describedby={problem ? `${id}-p${r.rid}` : undefined}
                              onChange={(e) => setRow(r.rid, { key: e.target.value })}
                            />
                            {problem ? (
                              <span id={`${id}-p${r.rid}`} className="text-xs text-danger">
                                {problem}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-2 py-1.5">
                            <Input
                              aria-label={`Name, row ${i + 1}`}
                              value={r.value}
                              aria-describedby={
                                drafted.has(matchKey(r.key)) ? `${id}-d${r.rid}` : undefined
                              }
                              onChange={(e) => setRow(r.rid, { value: e.target.value })}
                            />
                            {drafted.has(matchKey(r.key)) ? (
                              <span id={`${id}-d${r.rid}`} className="text-xs text-warning-text">
                                {flaggedNames.get(matchKey(r.key)) === r.value
                                  ? "AI draft · a number in it couldn't be checked"
                                  : "AI draft"}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-1 py-1.5">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Remove ${r.key || `row ${i + 1}`}`}
                              onClick={() => setRows((rs) => rs.filter((x) => x.rid !== r.rid))}
                            >
                              <Icon name="close" size={16} />
                            </Button>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-3 py-1.5 font-mono break-all">{r.key}</td>
                          <td className="px-3 py-1.5 break-words">{r.value}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-xs text-muted" aria-live="polite">
          {needle
            ? `${entryCount(matching.length)} match, of ${rows.length.toLocaleString("en-US")}.`
            : `Showing ${Math.min(limit, rows.length).toLocaleString("en-US")} of ${entryCount(rows.length)}.`}
        </p>
        {matching.length > limit ? (
          <Button variant="ghost" size="sm" onClick={() => setLimit((l) => l + PAGE)}>
            Show more
          </Button>
        ) : null}
      </div>

      {isNew ? null : (
        <LookupUnnamed
          lookupId={lookup.id}
          lookupKey={lookup.key}
          dimensionLabel={lookup.dimensionLabel}
          editing={editing}
          currency={currency}
          locale={locale}
          target={target}
          inDraft={new Set(rows.map((r) => matchKey(r.key)))}
          onName={(value, name) => {
            // Naming a value adds it to the draft, to be saved with the rest.
            setRows((rs) => [...rs, { key: value, value: name, rid: next.current++ }]);
          }}
        />
      )}

      {editing ? (
        <ImportPanel
          id={`${id}-import`}
          current={entries}
          dimensionLabel={lookup.dimensionLabel}
          onApply={(list) => {
            setRows(rowsOf(list));
            setImported(true);
            setFilter("");
            setLimit(PAGE);
          }}
        />
      ) : null}

      {editing && active ? (
        <div className="flex flex-col gap-3 border-t border-border pt-3">
          {stillFlagged.length > 0 ? (
            <label className="flex min-h-10 items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={vouched}
                onChange={(e) => setVouched(e.target.checked)}
                className="size-5 shrink-0 accent-(--action)"
              />
              <span>
                I checked the numbers in {listText(stillFlagged.map((n) => `“${n}”`))}: the check
                couldn&apos;t trace them to the data.
              </span>
            </label>
          ) : null}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-text-2">
              {touched && blocked
                ? "Fix the rows marked above, then accept."
                : touched && unvouched
                  ? "Change the flagged names, or tick that you checked them."
                  : isNew
                    ? "Nothing is made until you accept it."
                    : "Nothing changes until you accept it. Reports read the list as last saved."}
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="secondary" pending={pending} onClick={discardDraft}>
                Discard draft
              </Button>
              <Button pending={pending} onClick={accept}>
                {pending ? "Accepting…" : "Accept"}
              </Button>
            </div>
          </div>
        </div>
      ) : editing && changed ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-text-2">
            {touched && blocked
              ? "Fix the rows marked above, then save."
              : "Unsaved changes. Reports read the list as last saved."}
          </p>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button variant="secondary" pending={pending} onClick={discard}>
              Discard
            </Button>
            <Button pending={pending} onClick={save}>
              Save lookup
            </Button>
          </div>
        </div>
      ) : null}

      {/* A new lookup's draft has no history yet. */}
      <dl
        className={cn(
          "flex flex-col gap-1 text-xs text-muted sm:flex-row sm:flex-wrap sm:gap-x-6",
          isNew && "hidden",
        )}
      >
        <div className="flex gap-1">
          <dt>Made:</dt>
          <dd>
            <time dateTime={lookup.madeAt}>{lookup.madeAtText}</time>
            {lookup.madeBy ? ` by ${lookup.madeBy}` : ""}
          </dd>
        </div>
        <div className="flex gap-1">
          <dt>Last changed:</dt>
          <dd>
            <time dateTime={lookup.changedAt}>{lookup.changedAtText}</time>
            {lookup.changedBy ? ` by ${lookup.changedBy}` : ""}
          </dd>
        </div>
      </dl>

      <details className={cn("text-sm", isNew && "hidden")}>
        <summary className="flex min-h-10 cursor-pointer items-center font-medium text-action">
          Change log ({lookup.changes.length})
        </summary>
        <p className="mt-1 text-xs text-muted">
          A lookup applies its names to every date, earlier ones included.
        </p>
        <ol className="mt-2 flex flex-col gap-3">
          {lookup.changes.map((c) => (
            <li key={c.id} className="flex flex-col gap-0.5 border-l-2 border-border pl-3">
              <span className="text-xs text-muted">
                <time dateTime={c.at}>{c.atText}</time>
                {c.by ? ` · ${c.by}` : ""}
              </span>
              {c.lines.map((line) => (
                <span key={line} className="break-words text-text-2">
                  {line}
                </span>
              ))}
              {editing && c.undoable ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="self-start"
                  pending={pending}
                  aria-label={`Undo the change of ${c.atText}`}
                  onClick={() =>
                    run(
                      () => undoLookupChange(slug, brandId, lookup.id, c.id),
                      `${lookup.label} is back as it was before ${c.atText}.`,
                    )
                  }
                >
                  Undo
                </Button>
              ) : null}
            </li>
          ))}
        </ol>
      </details>

      {editable && own && !isNew ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {lookup.overridesTemplate ? (
            confirming ? (
              <Confirm
                ref={confirm.panel}
                question={`Reset ${lookup.label} to the workspace's? This brand's entries and change log go.`}
              >
                <Button
                  variant="danger"
                  size="sm"
                  pending={pending}
                  onClick={() =>
                    run(
                      () => resetLookupToTemplate(slug, brandId, lookup.id),
                      `${lookup.label} is the workspace's again.`,
                    )
                  }
                >
                  Reset
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                  Keep it
                </Button>
              </Confirm>
            ) : (
              <Button
                ref={confirm.opener}
                variant="ghost"
                size="sm"
                onClick={() => setConfirming(true)}
              >
                Reset to the workspace&apos;s
              </Button>
            )
          ) : lookup.readers.length > 0 ? (
            <p className="text-xs text-muted">
              It can&apos;t be deleted while {listText(lookup.readers)}{" "}
              {lookup.readers.length === 1 ? "reads" : "read"} it; archive it instead.
            </p>
          ) : confirming ? (
            <Confirm
              ref={confirm.panel}
              question={`Delete ${lookup.label}, its entries and its change log? Nothing reads it.`}
            >
              <Button variant="danger" size="sm" pending={pending} onClick={remove}>
                Delete
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirming(false)}>
                Keep it
              </Button>
            </Confirm>
          ) : (
            <Button
              ref={confirm.opener}
              variant="ghost"
              size="sm"
              onClick={() => setConfirming(true)}
            >
              Delete lookup
            </Button>
          )}
        </div>
      ) : null}
    </Card>
  );
}

const fallbackText = (f: LookupFallback) =>
  f.kind === "fixed" ? `“${f.value}”` : FALLBACK_LABELS[f.kind].toLowerCase();

/**
 * Who drafted a lookup draft and why (ADR 0037): the model's summary as text, with the numbers the
 * check flagged marked, what it adds, and that nothing changes until it's accepted.
 */
function DraftBanner({ draft }: { draft: LookupDraftProps }) {
  const count = draft.added.length;
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-warning-border bg-sunken px-3 py-3">
      <p className="text-xs font-semibold text-warning-text">{draft.by}</p>
      <p className="text-sm whitespace-pre-wrap">
        {flagRuns(draft.summary, draft.summaryFlags).map((run, i) =>
          run.flagged ? (
            <mark
              key={i}
              className="rounded-sm bg-warning-bg px-0.5 text-warning-text underline decoration-warning decoration-dotted underline-offset-2"
            >
              {run.text}
              <span className="sr-only"> {flagWords(run.reason)}</span>
            </mark>
          ) : (
            <span key={i}>{run.text}</span>
          ),
        )}
      </p>
      <p className="text-xs text-text-2">
        {draft.mode === "new"
          ? `A new lookup with ${entryCount(count)}. Change anything, then accept it to make it.`
          : `Names for ${count === 1 ? "1 value" : `${count.toLocaleString("en-US")} values`} with no name yet, marked below. Change anything, then accept to save them.`}
        {draft.namedSince > 0
          ? ` ${draft.namedSince === 1 ? "1 value it named has" : `${draft.namedSince} values it named have`} been named since, and keep${draft.namedSince === 1 ? "s" : ""} that name.`
          : ""}
      </p>
      {draft.flagged > 0 ? (
        <p className="text-xs text-warning-text">
          {draft.flagged === 1
            ? "1 number couldn't be checked against the data."
            : `${draft.flagged} numbers couldn't be checked against the data.`}{" "}
          Check before you accept.
        </p>
      ) : null}
    </div>
  );
}

/**
 * Paste two columns from a spreadsheet, or pick a CSV file, then see what it would do before it
 * touches the draft: rows added, renamed, unchanged and refused, merged into the list or
 * replacing it. Nothing is saved until the lookup is.
 */
function ImportPanel({
  id,
  current,
  dimensionLabel,
  onApply,
}: {
  id: string;
  current: readonly LookupEntry[];
  dimensionLabel: string;
  onApply: (entries: LookupEntry[]) => void;
}) {
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const show = (body: string, how = mode) => {
    setProblem(null);
    if (new Blob([body]).size > MAX_IMPORT_BYTES) {
      setPreview(null);
      return setProblem(
        "That's over 2 MB. Split it, or keep the lookup to names you manage by hand.",
      );
    }
    setPreview(previewImport(current, body, how, dimensionLabel));
  };
  const reset = () => {
    setText("");
    setPreview(null);
    setProblem(null);
  };
  return (
    <details ref={details} className="rounded-lg border border-border">
      <summary className="flex min-h-10 cursor-pointer items-center px-3 text-sm font-medium text-action">
        Paste or import a list
      </summary>
      <div className="flex flex-col gap-3 border-t border-border p-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className="text-[13px] font-medium">
            Two columns: the {dimensionLabel.toLowerCase()}, then its name
          </label>
          <textarea
            id={`${id}-text`}
            rows={5}
            value={text}
            spellCheck={false}
            className="w-full rounded-md border border-border-strong bg-surface p-2 font-mono text-sm focus-visible:border-focus focus-visible:outline-none"
            placeholder={"frm_1\tContact\nfrm_2\tQuote"}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
            }}
          />
          <span className="text-xs text-muted">
            Paste from a spreadsheet, or a CSV file&apos;s text. A header row is skipped.
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-file`} className="text-[13px] font-medium">
            Or pick a CSV file
          </label>
          <input
            id={`${id}-file`}
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            className="text-sm file:mr-3 file:min-h-10 file:rounded-md file:border file:border-border-strong file:bg-surface file:px-3 file:text-sm"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > MAX_IMPORT_BYTES) {
                setPreview(null);
                return setProblem("That file is over 2 MB.");
              }
              const body = await file.text();
              setText(body);
              show(body);
            }}
          />
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-[13px] font-medium">With the list as it is</legend>
          {(
            [
              ["merge", "Merge: add new values and rename listed ones"],
              ["replace", "Replace: the list becomes exactly this"],
            ] as const
          ).map(([value, text_]) => (
            <label key={value} className="flex min-h-10 items-center gap-2 text-sm">
              <input
                type="radio"
                name={`${id}-mode`}
                value={value}
                checked={mode === value}
                onChange={() => {
                  setMode(value);
                  if (preview) show(text, value);
                }}
                className="size-5 accent-(--action)"
              />
              {text_}
            </label>
          ))}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={text.trim() === ""}
            onClick={() => show(text)}
          >
            Preview
          </Button>
        </div>
        {problem ? (
          <Alert tone="danger" role="alert">
            {problem}
          </Alert>
        ) : null}
        {preview ? (
          <div className="flex flex-col gap-2" aria-live="polite">
            <ul className="flex flex-col gap-0.5 text-sm">
              <li>Added: {preview.added.length.toLocaleString("en-US")}</li>
              <li>Renamed: {preview.renamed.length.toLocaleString("en-US")}</li>
              <li>Unchanged: {preview.unchanged.toLocaleString("en-US")}</li>
              {mode === "replace" ? (
                <li>Removed: {preview.removed.length.toLocaleString("en-US")}</li>
              ) : null}
              <li>Refused: {preview.refused.length.toLocaleString("en-US")}</li>
            </ul>
            {preview.refused.length > 0 ? (
              <ul className="flex flex-col gap-0.5 text-xs text-text-2">
                {preview.refused.slice(0, 10).map((r) => (
                  <li key={r.line} className="break-all">
                    Line {r.line}
                    {r.key ? ` (${r.key})` : ""}: {REFUSAL_TEXT[r.reason]}
                  </li>
                ))}
                {preview.refused.length > 10 ? (
                  <li>And {preview.refused.length - 10} more.</li>
                ) : null}
              </ul>
            ) : null}
            {preview.problem ? (
              <Alert tone="warning">{preview.problem}</Alert>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    onApply(preview.entries);
                    reset();
                    details.current?.removeAttribute("open");
                  }}
                >
                  Put it in the list
                </Button>
                <Button variant="ghost" size="sm" onClick={reset}>
                  Clear
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </details>
  );
}

/** "A", "A and B", "A, B and C". */
function listText(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}
