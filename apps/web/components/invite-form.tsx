"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons, Select } from "@backcast/ui";
import { useActionState, useEffect, useState } from "react";
import type { InviteState } from "../app/(app)/w/[slug]/settings/members/actions.ts";
import { INVITED_ROLES, ROLE_COPY, type BrandOption } from "../lib/members.ts";
import { BrandAccessFields } from "./brand-access-fields.tsx";
import { useMarkNew } from "./new-marks.tsx";

type Action = (prev: InviteState, form: FormData) => Promise<InviteState>;

interface Invited {
  link: string;
  email: string;
  emailed?: "sent" | "failed" | "limited";
}

/**
 * "Invite someone": a dialog with the form. When the install can send email, Backcast emails
 * them the link; either way the same dialog then shows the link once, so it can be passed on by
 * hand. Closing it moves focus to the invitation under "Waiting to join", marked "New".
 */
export function InviteButton({
  action,
  emails,
  brands = null,
}: {
  action: Action;
  emails: boolean;
  /** The brands to choose from, where people can be given some of them (ADR 0060); null where not. */
  brands?: readonly BrandOption[] | null;
}) {
  const markNew = useMarkNew();
  const [invited, setInvited] = useState<Invited | null>(null);
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title={
        invited
          ? invited.emailed === "sent"
            ? `Invitation emailed to ${invited.email}`
            : `Send this link to ${invited.email}`
          : "Invite someone"
      }
      // Closing mid-send would drop the only answer with the link, and once it shows, only Done
      // puts it away.
      locked={sending || invited !== null}
      onClosed={() => {
        if (invited) {
          const email = invited.email;
          requestAnimationFrame(() =>
            document.querySelector<HTMLElement>(`[data-invite="${CSS.escape(email)}"]`)?.focus(),
          );
        }
        setInvited(null);
        setSending(false);
      }}
      trigger={(open) => (
        <Button size="sm" onClick={open}>
          Invite someone
        </Button>
      )}
    >
      {(close) =>
        invited ? (
          <NewLink invited={invited} onDone={close} />
        ) : (
          <InviteForm
            action={action}
            emails={emails}
            brands={brands}
            onCancel={close}
            onSending={setSending}
            onInvited={(i) => {
              markNew(i.email);
              setInvited(i);
            }}
          />
        )
      }
    </Modal>
  );
}

function InviteForm({
  action,
  emails,
  brands,
  onCancel,
  onSending,
  onInvited,
}: {
  action: Action;
  emails: boolean;
  brands: readonly BrandOption[] | null;
  onCancel: () => void;
  onSending: (sending: boolean) => void;
  onInvited: (invited: Invited) => void;
}) {
  const [state, formAction, pending] = useActionState<InviteState, FormData>(action, {});
  useEffect(() => onSending(pending), [pending]);
  useEffect(() => {
    if (state.link && state.invited) {
      onInvited({
        link: state.link,
        email: state.invited,
        ...(state.emailed ? { emailed: state.emailed } : {}),
      });
    }
    // Only a new answer reports an invitation, never a new onInvited.
  }, [state]);
  return (
    <form action={formAction} className="flex flex-col gap-4" aria-label="Invite someone">
      {state.error ? (
        <Alert tone="danger" role="alert" id="invite-error">
          {state.error}
        </Alert>
      ) : null}
      <Field id="invite-email" label="Email">
        <Input
          id="invite-email"
          name="email"
          type="email"
          required
          autoComplete="off"
          defaultValue={state.email}
          key={state.email ?? "form"}
          aria-invalid={state.field === "email" || undefined}
          aria-describedby={state.field === "email" ? "invite-error" : undefined}
        />
      </Field>
      {brands ? (
        <BrandAccessFields
          id="invite"
          roles={INVITED_ROLES}
          role="member"
          brands={brands}
          picked={null}
          {...(state.field === "brands" ? { invalid: true, errorId: "invite-error" } : {})}
        />
      ) : (
        <Field
          id="invite-role"
          label="Role"
          help="Members see every brand and report and change nothing. Admins also add brands, connections and targets, and invite people."
        >
          <Select
            id="invite-role"
            name="role"
            defaultValue={state.role ?? "member"}
            aria-describedby="invite-role-help"
          >
            <option value="member">{ROLE_COPY.member.label}</option>
            <option value="admin">{ROLE_COPY.admin.label}</option>
          </Select>
        </Field>
      )}
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" disabled={pending}>
          {emails
            ? pending
              ? "Sending…"
              : "Send invitation"
            : pending
              ? "Making link…"
              : "Make invitation link"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** The new invitation link, shown once, with whether it was emailed. */
function NewLink({ invited, onDone }: { invited: Invited; onDone: () => void }) {
  const { link, email, emailed } = invited;
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="flex flex-col gap-4">
      {emailed === "failed" ? (
        <Alert tone="warning" role="alert">
          The email didn&apos;t send. Check the server&apos;s email settings, and send this link
          yourself for now.
        </Alert>
      ) : null}
      {emailed === "limited" ? (
        <Alert tone="warning" role="alert">
          The hourly limit on invitation emails is reached, so this one wasn&apos;t emailed. Send
          them this link yourself.
        </Alert>
      ) : null}
      <p className="text-sm text-text-2">
        {emailed === "sent" ? "If it doesn't arrive, send them this link yourself. " : ""}
        It works for 7 days, once, and only for {email}. Anyone who has it can join as {email}, so
        send it only to them. This is the only time it&apos;s shown: if it&apos;s lost, invite them
        again for a new one.
      </p>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium">Invitation link</span>
        <code
          data-testid="invite-link"
          className="block rounded-md border border-border-strong bg-sunken px-3 py-2.5 font-mono text-[13px] break-all text-text select-all"
        >
          {link}
        </code>
        <span role="status" className="min-h-4 text-xs text-muted">
          {copied === "yes"
            ? "Copied to the clipboard."
            : copied === "failed"
              ? "Couldn't copy. Select the link and copy it yourself."
              : ""}
        </span>
      </div>
      <ModalButtons>
        <Button variant="secondary" onClick={onDone}>
          Done
        </Button>
        <Button onClick={copy}>{copied === "yes" ? "Copied" : "Copy link"}</Button>
      </ModalButtons>
    </div>
  );
}
