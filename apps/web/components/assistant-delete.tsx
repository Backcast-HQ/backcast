"use client";

import { Alert, Button, Modal, ModalButtons } from "@backcast/ui";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

/** Deletes one of the person's conversations, after a confirmation. It's gone for good. */
export function DeleteConversation({
  action,
  slug,
  brandId,
  conversationId,
  title,
  after,
}: {
  action: (form: FormData) => Promise<{ error?: string }>;
  slug: string;
  brandId: string;
  conversationId: string;
  title: string;
  /** Where to go once it's gone. */
  after: string;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      title="Delete this conversation?"
      description={`"${title}" and its answers are deleted for good.`}
      onClosed={() => setError(null)}
      trigger={(open) => (
        <Button variant="ghost" size="sm" onClick={open}>
          Delete
        </Button>
      )}
    >
      {(close) => (
        <div className="flex flex-col gap-3">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <ModalButtons onCancel={close} busy={busy}>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                start(async () => {
                  const form = new FormData();
                  form.set("slug", slug);
                  form.set("brandId", brandId);
                  form.set("conversationId", conversationId);
                  const result = await action(form);
                  if (result.error) {
                    setError(result.error);
                    return;
                  }
                  close();
                  router.push(after);
                })
              }
            >
              Delete
            </Button>
          </ModalButtons>
        </div>
      )}
    </Modal>
  );
}
