"use client";

import { Alert, Button, cn, Field, Icon, Input } from "@backcast/ui";
import { startTransition, useActionState, useState, type FormEvent } from "react";
import {
  connectSheetAction,
  readSheetAction,
  type SheetFormState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";
import {
  checkMapping,
  columnLetter,
  roleOf,
  suggestedMapping,
  type ColumnRole,
  type Mapping,
  type PreviewColumn,
  type SourceRead,
} from "../lib/table-mapping.ts";

const SELECT =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none";

interface Target {
  slug: string;
  brandId: string;
  provider: string;
  loginId: string;
}

/** What the wizard calls the thing it connects: a spreadsheet's tab, or a file at a link. */
interface Words {
  /** "sheet" or "file", in "Connect sheet" and "the sheet's columns". */
  noun: string;
  linkLabel: string;
  linkHelp: string;
  placeholder: string;
}

const SHEET: Words = {
  noun: "sheet",
  linkLabel: "Sheet link",
  linkHelp:
    "Copy it from the sheet's address bar. Row 1 must name the columns, and one column must hold dates.",
  placeholder: "https://docs.google.com/spreadsheets/d/…",
};

const FILE: Words = {
  noun: "file",
  linkLabel: "File link",
  linkHelp:
    "An https link to the CSV file. Its first line must name the columns, and one column must hold dates.",
  placeholder: "https://…/report.csv",
};

function Hidden({ values }: { values: Record<string, string> }) {
  return Object.entries(values).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

/**
 * Connecting a Google Sheets tab or a CSV file, in two steps on one page: paste the link and read
 * the columns, then say what each holds. Both are server-action forms, so they work without
 * JavaScript; with it, the mapping is checked as it changes.
 */
export function SheetWizard(target: Target) {
  const [state, action, pending] = useActionState<SheetFormState, FormData>(readSheetAction, {});
  const read = state.read;
  const words = target.provider === "csv" ? FILE : SHEET;
  return (
    <div className="flex flex-col gap-6">
      <form
        action={action}
        className="flex flex-col gap-4"
        aria-label={words.noun === "file" ? "File" : "Sheet"}
      >
        <Hidden values={{ ...target, ...(read && words === SHEET ? { readId: read.id } : {}) }} />
        {state.error ? (
          <Alert tone="danger" role="alert" id="sheet-error">
            {state.error}
          </Alert>
        ) : null}
        <Field id="sheet-link" label={words.linkLabel} help={words.linkHelp}>
          <Input
            id="sheet-link"
            name="link"
            type="url"
            required
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder={words.placeholder}
            defaultValue={state.link}
            aria-describedby="sheet-link-help"
          />
        </Field>
        {read && read.tabs.length > 1 ? (
          <Field id="sheet-tab" label="Tab" help="Each tab is its own connection.">
            <select
              id="sheet-tab"
              name="tab"
              defaultValue={read.tab ?? undefined}
              className={SELECT}
              aria-describedby="sheet-tab-help"
            >
              {read.tabs.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        <Button
          type="submit"
          variant={read ? "secondary" : "primary"}
          disabled={pending}
          className="sm:self-start"
        >
          {pending ? "Reading…" : read ? "Read the columns again" : "Read columns"}
        </Button>
      </form>
      {read ? (
        <SheetMapping
          // A fresh read starts a fresh mapping.
          key={`${read.id}!${read.tab ?? ""}!${read.preview.columns.map((c) => c.header).join("\u0000")}`}
          target={target}
          link={state.link ?? ""}
          read={read}
          words={words}
        />
      ) : null}
    </div>
  );
}

const ROLE_LABELS: Record<ColumnRole, string> = { skip: "Skip", text: "Text", number: "Number" };

function Samples({ column, asDates }: { column: PreviewColumn; asDates: boolean }) {
  if (column.samples.length === 0) return <span className="text-xs text-muted">Empty</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {column.samples.map((s, i) => (
        <span
          key={i}
          className="max-w-full truncate rounded-sm bg-sunken px-1.5 py-0.5 font-mono text-xs text-text-2"
        >
          {asDates && s.date ? s.date : s.text}
        </span>
      ))}
    </span>
  );
}

function ColumnNote({ id, message, blocking }: { id: string; message: string; blocking: boolean }) {
  return (
    <span
      id={id}
      className={cn(
        "flex items-start gap-1 text-xs",
        blocking ? "text-danger" : "text-warning-text",
      )}
    >
      <Icon name="alert" size={14} strokeWidth={2} className="mt-px shrink-0" />
      {message}
    </span>
  );
}

/** The mapping step: the date column, then a role for each other column, with its samples. */
function SheetMapping({
  target,
  link,
  read,
  words,
}: {
  target: Target;
  link: string;
  read: SourceRead;
  words: Words;
}) {
  const [state, action, pending] = useActionState<SheetFormState, FormData>(connectSheetAction, {});
  const { preview } = read;
  const [mapping, setMapping] = useState<Mapping>(() => suggestedMapping(preview));
  const problems = checkMapping(preview, mapping);
  const general = problems.filter((p) => p.column === null);
  const about = (header: string) => problems.find((p) => p.column === header);
  const blocked = problems.some((p) => p.blocking);
  const usable = preview.columns.filter((c) => c.problem === null);
  const dateColumn = preview.columns.find(
    (c) => c.problem === null && c.header === mapping.dateColumn,
  );
  const dateNote = mapping.dateColumn ? about(mapping.dateColumn) : undefined;
  const role = (c: PreviewColumn): ColumnRole => roleOf(mapping, c.header) ?? "skip";
  const setRole = (header: string, r: ColumnRole) =>
    setMapping((m) => ({ ...m, roles: { ...m.roles, [header]: r } }));

  return (
    <form
      action={action}
      // With JavaScript, submit without React's reset after the action: a failed connect must
      // keep the mapping the person sees, and the controlled fields would reset to their first
      // values. Without it, the form posts as usual.
      onSubmit={(e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => action(data));
      }}
      className="flex flex-col gap-5 border-t border-sunken pt-5"
    >
      <Hidden values={{ ...target, link, ...(read.tab === null ? {} : { tab: read.tab }) }} />
      {preview.columns.map((c) => (
        <input key={c.index} type="hidden" name={`header-${c.index}`} value={c.header} />
      ))}
      <div className="flex flex-col gap-1">
        <h2 className="font-display text-lg font-semibold break-words">{read.title}</h2>
        <p className="text-sm text-text-2">
          {read.tab === null ? "" : `${read.tab}: `}
          {preview.columns.length} {preview.columns.length === 1 ? "column" : "columns"},{" "}
          {preview.rows} {preview.rows === 1 ? "row" : "rows"} read to check them.
        </p>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert" id="mapping-error">
          {state.error}
        </Alert>
      ) : null}

      <Field
        id="date-column"
        label="Date column"
        help="Every row is placed on the day in this column. Rows without one are left out."
      >
        <select
          id="date-column"
          name="dateColumn"
          required
          value={mapping.dateColumn}
          onChange={(e) => {
            const header = e.target.value;
            setMapping((m) => {
              // The old date column goes back to what it looks like; the new one leaves the list.
              const old = preview.columns.find((c) => c.header === m.dateColumn);
              const roles = Object.fromEntries(
                Object.entries({
                  ...m.roles,
                  ...(old ? { [old.header]: old.suggested } : {}),
                }).filter(([h]) => h !== header),
              );
              return { dateColumn: header, roles };
            });
          }}
          className={SELECT}
          aria-describedby={dateNote ? "date-column-note" : "date-column-help"}
          aria-invalid={dateNote?.blocking ? true : undefined}
        >
          <option value="">Choose a column…</option>
          {usable.map((c) => (
            <option key={c.index} value={c.header}>
              {c.header}
            </option>
          ))}
        </select>
        {dateColumn ? <Samples column={dateColumn} asDates /> : null}
        {dateNote ? (
          <ColumnNote
            id="date-column-note"
            message={dateNote.message}
            blocking={dateNote.blocking}
          />
        ) : null}
      </Field>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[13px] font-medium">Other columns</legend>
        <p className="mb-1 text-xs text-muted">
          Text columns break rows down, such as by campaign or channel. Number columns are added up
          in reports. Skipped columns aren&apos;t read.
        </p>
        <ul className="divide-y divide-sunken overflow-hidden rounded-lg border border-border bg-surface">
          {preview.columns
            .filter((c) => c.header !== mapping.dateColumn || c.problem !== null)
            .map((c) => {
              const note = c.problem ? { message: c.problem, blocking: false } : about(c.header);
              const noteId = `column-${c.index}-note`;
              return (
                <li
                  key={c.index}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex items-baseline gap-2">
                      <span className="font-mono text-xs text-muted" aria-hidden>
                        {columnLetter(c.index)}
                      </span>
                      <span className="text-sm font-medium break-words" id={`column-${c.index}`}>
                        {c.header || `Column ${columnLetter(c.index)}`}
                      </span>
                    </span>
                    <Samples column={c} asDates={false} />
                    {note ? (
                      <ColumnNote id={noteId} message={note.message} blocking={note.blocking} />
                    ) : null}
                  </div>
                  {c.problem ? (
                    <input type="hidden" name={`role-${c.index}`} value="skip" />
                  ) : (
                    <div
                      role="radiogroup"
                      aria-labelledby={`column-${c.index}`}
                      aria-describedby={note ? noteId : undefined}
                      className="inline-flex shrink-0 self-start overflow-hidden rounded-md border border-border-strong"
                    >
                      {(["skip", "text", "number"] as const).map((r) => (
                        <label
                          key={r}
                          className={cn(
                            "flex h-9 cursor-pointer items-center px-3 text-[13px] font-medium",
                            "border-l border-border-strong first:border-l-0",
                            "has-[:focus-visible]:shadow-[inset_0_0_0_2px_var(--focus)]",
                            role(c) === r
                              ? "bg-action text-action-text"
                              : "bg-surface text-text hover:bg-secondary-hover",
                          )}
                        >
                          <input
                            type="radio"
                            name={`role-${c.index}`}
                            value={r}
                            checked={role(c) === r}
                            onChange={() => setRole(c.header, r)}
                            className="sr-only"
                          />
                          {ROLE_LABELS[r]}
                        </label>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
        </ul>
      </fieldset>

      {general.length > 0 ? (
        <ul className="flex flex-col gap-1" id="mapping-problems" aria-live="polite">
          {general.map((p) => (
            <li key={p.message}>
              <ColumnNote
                id={`problem-${p.message.length}`}
                message={p.message}
                blocking={p.blocking}
              />
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted">
        Backcast checks the mapping against the {words.noun} again before connecting. Each number
        column becomes a custom metric named after its header, such as{" "}
        <code className="font-mono">custom.spend</code>, that the query API reads. Dashboards
        can&apos;t show custom metrics yet.
      </p>
      <Button
        type="submit"
        disabled={pending || blocked}
        aria-describedby={general.length > 0 ? "mapping-problems" : undefined}
        className="sm:self-start"
      >
        {pending ? "Connecting…" : `Connect ${words.noun}`}
      </Button>
    </form>
  );
}
