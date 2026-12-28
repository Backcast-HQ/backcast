"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useEffect, useRef, useState } from "react";
import {
  createReportAction,
  deleteReportAction,
  duplicateReportAction,
  type NewReportState,
} from "../../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts";
import { submitted, TemplateGallery, type GalleryChoice } from "./template-gallery.tsx";
import { quoted, type ActionResult } from "../../lib/action-result.ts";
import { useFormAction } from "../../lib/use-action.ts";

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
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="Duplicate this report"
      description="The copy starts from this report's draft, changes not yet published included, with the same pages, controls and template. It isn't published until you publish it."
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button variant="secondary" size="sm" onClick={open} className="print:hidden">
          Duplicate…
        </Button>
      )}
    >
      {(close) => (
        <DuplicateForm
          fields={{ slug, brandId, reportId }}
          name={name}
          close={close}
          onSending={setSending}
        />
      )}
    </Modal>
  );
}

function DuplicateForm({
  fields,
  name,
  close,
  onSending,
}: {
  fields: Record<string, string>;
  name: string;
  close: () => void;
  onSending: (sending: boolean) => void;
}) {
  // Only a refusal comes back; a copy moves on to the builder.
  const { state, pending, form } = useFormAction<ActionResult>((_prev, sent) =>
    duplicateReportAction(sent),
  );
  useEffect(() => onSending(pending), [pending]);
  return (
    <form {...form} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert" id="duplicate-report-error">
          {state.error}
        </Alert>
      ) : null}
      {Object.entries(fields).map(([field, value]) => (
        <input key={field} type="hidden" name={field} value={value} />
      ))}
      <Field id="duplicate-report-name" label="Name">
        <Input
          id="duplicate-report-name"
          name="name"
          required
          maxLength={120}
          defaultValue={`${name} copy`.slice(0, 120)}
          autoComplete="off"
          {...(state.field === "name"
            ? { "aria-invalid": true as const, "aria-describedby": "duplicate-report-error" }
            : {})}
        />
      </Field>
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" pending={pending}>
          {pending ? "Duplicating…" : "Duplicate"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** A choice of what a new report starts with: blank, every starter, one starter, or a template. */
export type StartOption = GalleryChoice;

/**
 * "New report": a gallery of what it can start with (blank, the starters that suit the brand, each
 * starter, then templates by source), each drawn as its layout. One click on a card makes the
 * report and opens it in the builder; the name is optional and defaults to the card's.
 */
export function NewReportButton({
  slug,
  brandId,
  choices,
}: {
  slug: string;
  brandId: string;
  choices: readonly StartOption[];
}) {
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="New report"
      description="Pick what it starts with. You can change everything next."
      locked={sending}
      onClosed={() => setSending(false)}
      className="w-[min(880px,calc(100vw-32px))]"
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
  onCancel,
  onSending,
}: {
  slug: string;
  brandId: string;
  choices: readonly StartOption[];
  onCancel: () => void;
  onSending: (sending: boolean) => void;
}) {
  const { state, pending, form } = useFormAction<NewReportState>(createReportAction);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    onSending(pending);
  }, [pending]);
  // A refusal shows at the top, which may be screens above the card picked (now disabled, so
  // focus is lost): bring it into view and focus it.
  const refusal = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.error) refusal.current?.focus();
  }, [state]);
  return (
    <form
      {...form}
      onSubmit={(e) => {
        setChosen(submitted(e.nativeEvent));
        form.onSubmit(e);
      }}
      className="flex flex-col gap-4"
      aria-label="New report"
    >
      {state.error ? (
        <Alert tone="danger" role="alert" id="new-report-error" ref={refusal} tabIndex={-1}>
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <Field
        id="new-report-name"
        label="Name"
        help="Optional: leave it empty to use the name of what you pick."
      >
        <Input
          id="new-report-name"
          name="name"
          maxLength={120}
          autoComplete="off"
          defaultValue={state.name}
          // Enter would send the first card, Blank: a card is always picked by hand.
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
          }}
          aria-describedby={
            state.error ? "new-report-name-help new-report-error" : "new-report-name-help"
          }
          {...(state.error ? { "aria-invalid": true as const } : {})}
        />
      </Field>
      <TemplateGallery
        choices={choices}
        builtIn="Start with"
        pending={pending}
        chosen={chosen}
        verb="Making report…"
      />
      <ModalButtons onCancel={onCancel} busy={pending}>
        {null}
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
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="Delete this report?"
      description={`“${name}” goes for everyone in the workspace, and links to it stop working. This can't be undone.`}
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open}>
          Delete…
        </Button>
      )}
    >
      {(close) => (
        <DeleteForm
          fields={{ slug, brandId, reportId }}
          name={name}
          close={close}
          onSending={setSending}
        />
      )}
    </Modal>
  );
}

function DeleteForm({
  fields,
  name,
  close,
  onSending,
}: {
  fields: Record<string, string>;
  name: string;
  close: () => void;
  onSending: (sending: boolean) => void;
}) {
  // Only a refusal comes back; a delete moves on to the list.
  const { state, pending, form } = useFormAction<ActionResult>(
    (_prev, sent) => deleteReportAction(sent),
    { moved: `Report ${quoted(name)} deleted.` },
  );
  useEffect(() => onSending(pending), [pending]);
  return (
    <form {...form} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      {Object.entries(fields).map(([field, value]) => (
        <input key={field} type="hidden" name={field} value={value} />
      ))}
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" variant="danger" pending={pending}>
          {pending ? "Deleting…" : "Delete report"}
        </Button>
      </ModalButtons>
    </form>
  );
}
