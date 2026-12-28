"use client";

import { Alert, Button, Modal, ModalButtons } from "@backcast/ui";
import { useState } from "react";
import type { ActionResult } from "../lib/action-result.ts";
import { useAct } from "../lib/use-action.ts";

/** Deletes one of the person's conversations, after a confirmation. It's gone for good. */
export function DeleteConversation({
  action,
  slug,
  brandId,
  conversationId,
  title,
  onDeleted,
}: {
  action: (form: FormData) => Promise<ActionResult>;
  slug: string;
  brandId: string;
  conversationId: string;
  title: string;
  /** Told once it's gone. */
  onDeleted: () => void;
}) {
  const [act, busy] = useAct();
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
          {error ? (
            <Alert tone="danger" role="alert">
              {error}
            </Alert>
          ) : null}
          <ModalButtons onCancel={close} busy={busy}>
            <Button
              variant="danger"
              pending={busy}
              onClick={() => {
                const form = new FormData();
                form.set("slug", slug);
                form.set("brandId", brandId);
                form.set("conversationId", conversationId);
                act(() => action(form), {
                  onError: setError,
                  onDone: () => {
                    close();
                    onDeleted();
                  },
                });
              }}
            >
              Delete
            </Button>
          </ModalButtons>
        </div>
      )}
    </Modal>
  );
}
