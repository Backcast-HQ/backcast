"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useActionState, useState } from "react";
import {
  scheduleDeletionAction,
  signInAgainAction,
  type DeletionState,
} from "../app/(app)/w/[slug]/settings/workspace/actions.ts";
import { confirmsSlug } from "../lib/workspace-deletion-copy.ts";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The Danger zone's button and its dialog (ADR 0039): says what goes, asks an owner who signed in
 * over 15 minutes ago to sign in again, and otherwise to type the workspace's address. The delete
 * button stays off until it's typed.
 */
export function DeleteWorkspace({
  slug,
  name,
  brands,
  members,
  fresh,
}: {
  slug: string;
  name: string;
  brands: number;
  members: number;
  /** Signed in within the last 15 minutes. */
  fresh: boolean;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Modal
      title={`Delete ${name}?`}
      locked={pending}
      onClosed={() => setPending(false)}
      trigger={(open) => (
        <Button variant="danger" size="sm" onClick={open}>
          Delete workspace…
        </Button>
      )}
    >
      {(close) => (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2 text-sm text-text-2">
            <p>
              This deletes {plural(brands, "brand", "brands")} and everything in them: connections,
              reports, targets, all synced data and stored credentials. The{" "}
              {plural(members, "person", "people")} in it lose access, and anyone who belongs to no
              other workspace loses their account, you included.
            </p>
            <p>
              The workspace is locked at once and deleted after 7 days. Until then any owner can
              cancel, and every owner gets an email.
            </p>
          </div>
          {fresh ? (
            <ConfirmForm slug={slug} onCancel={close} onPending={setPending} />
          ) : (
            <SignInAgain slug={slug} onCancel={close} />
          )}
        </div>
      )}
    </Modal>
  );
}

function ConfirmForm({
  slug,
  onCancel,
  onPending,
}: {
  slug: string;
  onCancel: () => void;
  onPending: (pending: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const [state, action, pending] = useActionState<DeletionState, FormData>(async (prev, form) => {
    onPending(true);
    try {
      return await scheduleDeletionAction(prev, form);
    } finally {
      onPending(false);
    }
  }, {});
  const ready = confirmsSlug(typed, slug);
  // The 15 minutes ran out while the dialog was open: the same offer it opens with when they have.
  if (state.signInAgain) return <SignInAgain slug={slug} onCancel={onCancel} />;
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <Field id="delete-confirm" label={`Type ${slug} to confirm`}>
        <Input
          id="delete-confirm"
          name="confirm"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={state.error ? true : undefined}
        />
      </Field>
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" variant="danger" disabled={!ready || pending}>
          {pending ? "Scheduling…" : "Delete workspace"}
        </Button>
      </ModalButtons>
    </form>
  );
}

function SignInAgain({ slug, onCancel }: { slug: string; onCancel: () => void }) {
  const [state, action, pending] = useActionState<DeletionState, FormData>(signInAgainAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      <Alert tone="warning">
        For your security, sign in again before deleting this workspace. You&apos;ll come back here.
      </Alert>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Signing out…" : "Sign in again"}
        </Button>
      </ModalButtons>
    </form>
  );
}
