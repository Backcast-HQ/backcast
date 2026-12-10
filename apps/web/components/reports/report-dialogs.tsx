"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useActionState, useEffect, useState } from "react";
import {
  createReportAction,
  deleteReportAction,
  type NewReportState,
} from "../../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts";

/** A choice of what a new report starts with: blank, every starter, or one starter. */
export interface StartOption {
  key: string;
  name: string;
  description: string;
  /** The metrics it shows, by label. */
  metrics?: string | undefined;
  /** Why the brand can't fill it yet, when it can't. */
  missing?: string | undefined;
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
        {choices.map((c) => {
          const id = `new-report-start-${c.key}`;
          return (
            <div key={c.key} className="flex items-start gap-2.5">
              <input
                type="radio"
                id={id}
                name="start"
                value={c.key}
                defaultChecked={(state.start ?? initial) === c.key}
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
        })}
      </fieldset>
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Making report…" : "Make report"}
        </Button>
      </ModalButtons>
    </form>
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
