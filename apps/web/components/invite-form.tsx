"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState, useEffect, useRef, useState } from "react";
import type { InviteState } from "../app/(app)/w/[slug]/settings/members/actions.ts";
import { ROLE_COPY } from "../lib/members.ts";

type Action = (prev: InviteState, form: FormData) => Promise<InviteState>;

const SELECT =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text";

/**
 * Invites someone by email. When the install can send email, Backcast emails them the link;
 * either way the link is shown once, so it can be passed on by hand.
 */
export function InviteForm({ action, emails }: { action: Action; emails: boolean }) {
  const [state, formAction, pending] = useActionState<InviteState, FormData>(action, {});
  return (
    <div className="flex flex-col gap-4">
      {state.link && state.invited ? (
        <NewLink
          key={state.link}
          link={state.link}
          email={state.invited}
          {...(state.emailed ? { emailed: state.emailed } : {})}
        />
      ) : null}
      <form action={formAction} className="flex flex-col gap-4">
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
            defaultValue={state.link ? "" : state.email}
            key={state.link ?? "form"}
            aria-invalid={state.field === "email" || undefined}
            aria-describedby={state.field === "email" ? "invite-error" : undefined}
          />
        </Field>
        <Field
          id="invite-role"
          label="Role"
          help="Members see every brand and report and change nothing. Admins also add brands, connections and targets, and invite people."
        >
          <select
            id="invite-role"
            name="role"
            defaultValue={state.role ?? "member"}
            className={SELECT}
            aria-describedby="invite-role-help"
          >
            <option value="member">{ROLE_COPY.member.label}</option>
            <option value="admin">{ROLE_COPY.admin.label}</option>
          </select>
        </Field>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
          {emails
            ? pending
              ? "Sending…"
              : "Send invitation"
            : pending
              ? "Making link…"
              : "Make invitation link"}
        </Button>
      </form>
    </div>
  );
}

/** The new invitation link, shown once, and whether it was emailed. */
function NewLink({
  link,
  email,
  emailed,
}: {
  link: string;
  email: string;
  emailed?: "sent" | "failed" | "limited";
}) {
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  if (done) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section
      aria-labelledby="new-link-heading"
      className="flex flex-col gap-3 rounded-[10px] border border-info-border bg-info-bg px-3.5 py-3 text-info-text"
    >
      <h3 id="new-link-heading" ref={heading} tabIndex={-1} className="text-sm font-semibold">
        {emailed === "sent" ? `Invitation emailed to ${email}` : `Send this link to ${email}`}
      </h3>
      {emailed === "failed" ? (
        <p className="text-sm font-medium">
          The email didn&apos;t send. Check the server&apos;s email settings, and send this link
          yourself for now.
        </p>
      ) : null}
      {emailed === "limited" ? (
        <p className="text-sm font-medium">
          This workspace has sent its 20 invitation emails for the hour, so this one wasn&apos;t
          emailed. Send them this link yourself.
        </p>
      ) : null}
      <p className="text-sm">
        {emailed === "sent" ? "If it doesn't arrive, send them this link yourself. " : ""}
        It works for 7 days, once, and only for {email}. Anyone who has it can join as {email}, so
        send it only to them. This is the only time it&apos;s shown: if it&apos;s lost, invite them
        again for a new one.
      </p>
      <code
        data-testid="invite-link"
        className="block rounded-md border border-border bg-surface px-3 py-2 font-mono text-[13px] break-all text-text select-all"
      >
        {link}
      </code>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button variant="secondary" size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy link"}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDone(true)}>
          Done
        </Button>
        <span role="status" className="text-xs">
          {copied ? "Copied to the clipboard." : ""}
        </span>
      </div>
    </section>
  );
}
