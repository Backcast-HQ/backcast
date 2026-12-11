"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useActionState, useEffect, useState } from "react";
import {
  createReportAction,
  deleteReportAction,
  duplicateReportAction,
  saveMonthlyReportAction,
  type NewReportState,
} from "../../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts";

/**
 * "Save as a report" on the monthly report: names it, then makes a saved report from the Monthly
 * report starter set to this month, and opens it in the builder.
 */
export function SaveMonthlyButton({
  slug,
  brandId,
  month,
  name,
}: {
  slug: string;
  brandId: string;
  month: string;
  name: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Modal
      title="Save as a report"
      description="A saved report starts from this one, set to this month. You can change everything after."
      locked={pending}
      onClosed={() => setError(null)}
      trigger={(open) => (
        <Button variant="secondary" size="sm" onClick={open} className="print:hidden">
          Save as a report
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          action={async (form) => {
            setPending(true);
            const answer = await saveMonthlyReportAction(form);
            // Only a refusal comes back; a save moves on to the builder.
            setPending(false);
            setError(answer.error);
          }}
        >
          {error ? (
            <Alert tone="danger" role="alert" id="save-monthly-error">
              {error}
            </Alert>
          ) : null}
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="month" value={month} />
          <Field id="save-monthly-name" label="Name">
            <Input
              id="save-monthly-name"
              name="name"
              required
              maxLength={120}
              defaultValue={name}
              autoComplete="off"
              {...(error
                ? { "aria-invalid": true as const, "aria-describedby": "save-monthly-error" }
                : {})}
            />
          </Field>
          <ModalButtons onCancel={close} busy={pending}>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save report"}
            </Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}

/**
 * "Duplicate…" on a report: names the copy, then makes it from the report as it is in the builder
 * and opens the copy there.
 */
export function DuplicateReportButton({
  slug,
  brandId,
  reportId,
  name,
}: {
  slug: string;
  brandId: string;
  reportId: string;
  name: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Modal
      title="Duplicate this report"
      description="The copy starts from this report's draft, changes not yet published included, with the same pages, controls and template. It isn't published until you publish it."
      locked={pending}
      onClosed={() => setError(null)}
      trigger={(open) => (
        <Button variant="secondary" size="sm" onClick={open} className="print:hidden">
          Duplicate…
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          action={async (form) => {
            setPending(true);
            const answer = await duplicateReportAction(form);
            // Only a refusal comes back; a copy moves on to the builder.
            setPending(false);
            setError(answer.error);
          }}
        >
          {error ? (
            <Alert tone="danger" role="alert" id="duplicate-report-error">
              {error}
            </Alert>
          ) : null}
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="reportId" value={reportId} />
          <Field id="duplicate-report-name" label="Name">
            <Input
              id="duplicate-report-name"
              name="name"
              required
              maxLength={120}
              defaultValue={`${name} copy`.slice(0, 120)}
              autoComplete="off"
              {...(error
                ? { "aria-invalid": true as const, "aria-describedby": "duplicate-report-error" }
                : {})}
            />
          </Field>
          <ModalButtons onCancel={close} busy={pending}>
            <Button type="submit" disabled={pending}>
              {pending ? "Duplicating…" : "Duplicate"}
            </Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}

/** A choice of what a new report starts with: blank, every starter, or one starter. */
export interface StartOption {
  key: string;
  name: string;
  description: string;
  /** The metrics it shows, by label. */
  metrics?: string | undefined;
  /** Why the brand can't fill it yet, when it can't. */
  missing?: string | undefined;
  /** For a template beyond the built-in starters: the section it's listed under. */
  source?: string | undefined;
}

/**
 * "New report": a name and what it starts with (blank, the starters that suit the brand, or one
 * starter), then the builder opens on it.
 */
export function NewReportButton({
  slug,
  brandId,
  choices,
  initial,
}: {
  slug: string;
  brandId: string;
  choices: readonly StartOption[];
  initial: string;
}) {
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="New report"
      description="Name it and pick what it starts with. You can change everything next."
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button size="sm" onClick={open}>
          New report
        </Button>
      )}
    >
      {(close) => (
        <NewReportForm
          slug={slug}
          brandId={brandId}
          choices={choices}
          initial={initial}
          onCancel={close}
          onSending={setSending}
        />
      )}
    </Modal>
  );
}

function NewReportForm({
  slug,
  brandId,
  choices,
  initial,
  onCancel,
  onSending,
}: {
  slug: string;
  brandId: string;
  choices: readonly StartOption[];
  initial: string;
  onCancel: () => void;
  onSending: (sending: boolean) => void;
}) {
  const [state, action, pending] = useActionState<NewReportState, FormData>(createReportAction, {});
  useEffect(() => {
    onSending(pending);
  }, [pending]);
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="New report">
      {state.error ? (
        <Alert tone="danger" role="alert" id="new-report-error">
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <Field id="new-report-name" label="Name">
        <Input
          id="new-report-name"
          name="name"
          required
          maxLength={120}
          autoComplete="off"
          defaultValue={state.name}
          {...(state.error
            ? { "aria-invalid": true as const, "aria-describedby": "new-report-error" }
            : {})}
        />
      </Field>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-[13px] font-medium">Start with</legend>
        {choices
          .filter((c) => !c.source)
          .map((c) => (
            <StartRadio key={c.key} choice={c} checked={(state.start ?? initial) === c.key} />
          ))}
        {[...new Set(choices.flatMap((c) => (c.source ? [c.source] : [])))].map((source) => (
          <fieldset key={source} className="mt-2 flex flex-col gap-2">
            <legend className="mb-1.5 text-[13px] font-medium">{source}</legend>
            {choices
              .filter((c) => c.source === source)
              .map((c) => (
                <StartRadio key={c.key} choice={c} checked={(state.start ?? initial) === c.key} />
              ))}
          </fieldset>
        ))}
      </fieldset>
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Making report…" : "Make report"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** One "Start with" radio: its name, what it is, the metrics it shows, and what it still needs. */
function StartRadio({ choice: c, checked }: { choice: StartOption; checked: boolean }) {
  const id = `new-report-start-${c.key.replace(/[^a-z0-9-]/gi, "-")}`;
  return (
    <div className="flex items-start gap-2.5">
      <input
        type="radio"
        id={id}
        name="start"
        value={c.key}
        defaultChecked={checked}
        aria-describedby={`${id}-help`}
        className="mt-0.5 size-4 shrink-0 accent-action"
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {c.name}
        </label>
        <span id={`${id}-help`} className="text-xs text-muted">
          {c.description}
          {c.metrics ? <span className="block">Shows {c.metrics}.</span> : null}
          {c.missing ? <span className="block text-warning-text">{c.missing}</span> : null}
        </span>
      </div>
    </div>
  );
}

/** "Delete report…": asks first, in a dialog, then deletes it and goes back to the list. */
export function DeleteReportButton({
  slug,
  brandId,
  reportId,
  name,
}: {
  slug: string;
  brandId: string;
  reportId: string;
  name: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title="Delete this report?"
      description={`“${name}” goes for everyone in the workspace, and links to it stop working. This can't be undone.`}
      locked={pending}
      onClosed={() => setError(null)}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open}>
          Delete…
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          action={async (form) => {
            setPending(true);
            const answer = await deleteReportAction(form);
            // Only a refusal comes back; a delete moves on to the list.
            setPending(false);
            setError(answer.error);
          }}
        >
          {error ? (
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
          ) : null}
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="reportId" value={reportId} />
          <ModalButtons onCancel={close} busy={pending}>
            <Button type="submit" variant="danger" disabled={pending}>
              {pending ? "Deleting…" : "Delete report"}
            </Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}
