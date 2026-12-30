"use client";

import type { LeftBehind } from "@backcast/db";
import { Alert, Button, Field, Input } from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import { MessagePanel } from "../../message-panel.tsx";
import { TakeOver } from "../../take-over.tsx";
import { usePageForm } from "../../use-page-form.ts";
import { heldAsOwner, heldWithPassword, mailLink, type HeldState } from "./actions.ts";

const LINK = "font-semibold text-action underline underline-offset-2";

/** Nothing's waiting any more, and starting again is all there is. */
export function StartAgain({ children }: { children?: ReactNode }) {
  return (
    <MessagePanel id="start-again" title="Start again">
      <p>
        {children ??
          "This took too long, or was finished or tried too many times already. Nothing has changed."}
      </p>
      <p>
        <Link href="/sign-in" className={LINK}>
          Back to signing in
        </Link>
      </p>
    </MessagePanel>
  );
}

function Problem({ id, state }: { id: string; state: HeldState }) {
  if (!state.error) return null;
  return (
    <Alert tone="danger" role="alert" id={id}>
      {state.error}
    </Alert>
  );
}

/** The account's password, once, after which both ways in work. */
export function PasswordForm({ email }: { email: string }) {
  const { state, pending, form } = usePageForm<HeldState>(heldWithPassword);
  if (state.expired) return <StartAgain />;
  return (
    <form {...form} className="flex flex-col gap-4">
      <Problem id="password-error" state={state} />
      {/* So a password manager knows whose it is. */}
      <input
        type="text"
        autoComplete="username"
        value={email}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
      <Field
        id="password"
        label="Password"
        help="Only if you chose it yourself. If someone gave it to you, go on without it."
      >
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={128}
          aria-invalid={state.field === "password" ? true : undefined}
          aria-describedby={
            state.field === "password" ? "password-error password-help" : "password-help"
          }
        />
      </Field>
      <Button type="submit" size="lg" pending={pending} className="w-full">
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

/** Goes on as the address's owner, with what that ends when it ends anything. */
export function OwnerForm({ left, label }: { left: LeftBehind | null; label: string }) {
  const { state, pending, form } = usePageForm<HeldState>(heldAsOwner);
  if (state.expired) return <StartAgain />;
  return (
    <form {...form} className="flex flex-col gap-4">
      <Problem id="owner-error" state={state} />
      {left ? <TakeOver left={left} /> : null}
      <Button
        type="submit"
        size="lg"
        variant={left ? "secondary" : "primary"}
        pending={pending}
        className="w-full"
      >
        {pending ? "Signing in…" : label}
      </Button>
    </form>
  );
}

/** Asks for the link that proves the address. */
export function MailForm({ email }: { email: string }) {
  const { state, pending, form } = usePageForm<HeldState>(mailLink);
  if (state.expired) return <StartAgain />;
  if (state.mailed) {
    return (
      <MessagePanel id="check-email" title="Check your email">
        <p>
          If <strong className="break-all">{email}</strong> can sign in here, we&apos;ve sent it a
          link. Open it <strong>in this browser</strong>, within 15 minutes: it won&apos;t work in
          another.
        </p>
        <p className="text-muted">
          No email after a few minutes? If you have an account,{" "}
          <Link href="/forgot-password" className="text-action underline underline-offset-2">
            set a new password
          </Link>{" "}
          instead.
        </p>
      </MessagePanel>
    );
  }
  return (
    <form {...form} className="flex flex-col gap-3">
      <Problem id="mail-error" state={state} />
      <Button type="submit" size="lg" variant="secondary" pending={pending} className="w-full">
        {pending ? "Sending…" : "Email me a link"}
      </Button>
    </form>
  );
}
