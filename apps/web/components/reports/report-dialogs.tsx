"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useActionState, useEffect, useState } from "react";
import {
  createReportAction,
  deleteReportAction,
  type NewReportState,
} from "../../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts";

/** "New report": names it, makes it empty, and opens it in the builder. */
export function NewReportButton({ slug, brandId }: { slug: string; brandId: string }) {
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="New report"
      description="Name it now; you add tabs, numbers, charts and tables next."
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button size="sm" onClick={open}>
          New report
        </Button>
      )}
    >
      {(close) => (
        <NewReportForm slug={slug} brandId={brandId} onCancel={close} onSending={setSending} />
      )}
    </Modal>
  );
}

function NewReportForm({
  slug,
  brandId,
  onCancel,
  onSending,
}: {
  slug: string;
  brandId: string;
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
