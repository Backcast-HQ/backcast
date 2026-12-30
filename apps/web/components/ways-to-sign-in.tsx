"use client";

import type { SignInWay } from "@backcast/auth";
import { Alert, Badge, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { addWay, removeWay, savePassword, type WayState } from "../app/(app)/account/actions.ts";
import { useFormAction } from "../lib/use-action.ts";
import { ButtonForm } from "./action-forms.tsx";

const TITLES: Record<SignInWay, string> = {
  password: "Password",
  google: "Google",
  microsoft: "Microsoft",
};

/** One way to sign in, on or not. */
export interface WayRow {
  way: SignInWay;
  on: boolean;
  /** It can be added, or used: this install offers it. */
  offered: boolean;
  /** Microsoft or Google never said the address is theirs. */
  unvouched: boolean;
  /** Something else that works would be left. */
  removable: boolean;
  /** Nothing else works. */
  alone: boolean;
  /** What goes with it: with the password, any whose provider never said the address is theirs. */
  takes: readonly SignInWay[];
}

/** The person's ways to sign in, each with what they can do to it while the sign-in is recent. */
export function WaysToSignIn({
  rows,
  email,
  change,
}: {
  rows: readonly WayRow[];
  email: string;
  /** Whether they may change anything now. */
  change: boolean;
}) {
  return (
    <ul aria-label="Ways to sign in" className="flex flex-col divide-y divide-sunken">
      {rows.map((row) => (
        <li key={row.way} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
          <div className="flex min-w-0 flex-1 basis-52 flex-col gap-1">
            <span className="flex items-center gap-2 text-sm font-medium">
              {TITLES[row.way]}
              <Badge tone={row.on ? "success" : "neutral"}>{row.on ? "On" : "Off"}</Badge>
            </span>
            <span className="text-xs text-muted">{detail(row, email)}</span>
          </div>
          {change ? <Actions row={row} email={email} /> : null}
        </li>
      ))}
    </ul>
  );
}

function detail(row: WayRow, email: string): string {
  const { way, on, offered, unvouched, removable, alone, takes } = row;
  const name = TITLES[way];
  if (way === "password") {
    if (!on) return "You sign in without one.";
    if (alone) return `With ${email}. It's your only way in for now.`;
    if (removable) return `With ${email}.`;
    const [other = "microsoft"] = takes;
    return `With ${email}. To remove it, first add a way in besides ${TITLES[other]}, which never told us that this email address is yours.`;
  }
  if (!on) return `Add it to sign in with the ${name} account for ${email}.`;
  if (!offered) return "This Backcast doesn't offer it any more, so it does nothing.";
  if (unvouched) {
    return `${name} never told us that this email address is yours. Changing your password or removing it removes this, and you can add it again.`;
  }
  return removable ? `The ${name} account for ${email}.` : "It's your only way in for now.";
}

function Actions({ row, email }: { row: WayRow; email: string }) {
  const { way, on, offered, removable } = row;
  if (way === "password") {
    return (
      <div className="flex flex-wrap gap-2">
        <PasswordDialog on={on} email={email} />
        {on && removable ? <RemoveDialog way={way} email={email} takes={row.takes} /> : null}
      </div>
    );
  }
  if (on) return removable ? <RemoveDialog way={way} email={email} takes={row.takes} /> : null;
  if (!offered) return null;
  return (
    <ButtonForm
      action={addWay}
      fields={{ way }}
      label={
        <>
          Add<span className="sr-only"> {TITLES[way]}</span>
        </>
      }
      waiting="One moment…"
      button={{ variant: "secondary", size: "sm" }}
    />
  );
}

/** For a form that asks for the password there is. */
function CurrentPassword({ state }: { state: WayState }) {
  const invalid = state.field === "current";
  return (
    <Field
      id="current"
      label="Current password"
      help={
        <Link href="/forgot-password" className="text-action underline underline-offset-2">
          Forgot it?
        </Link>
      }
    >
      <Input
        id="current"
        name="current"
        type="password"
        autoComplete="current-password"
        required
        maxLength={128}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? "way-error" : undefined}
      />
    </Field>
  );
}

/** A dialog with one form in it, which closes once it's done. */
function Dialog({
  title,
  trigger,
  children,
}: {
  title: string;
  trigger: { label: ReactNode; danger?: boolean };
  children: (close: () => void, onSending: (sending: boolean) => void) => ReactNode;
}) {
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title={title}
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button
          size="sm"
          variant={trigger.danger ? "ghost" : "secondary"}
          className={trigger.danger ? "text-danger" : undefined}
          onClick={open}
        >
          {trigger.label}
        </Button>
      )}
    >
      {(close) => children(close, setSending)}
    </Modal>
  );
}

/** So a password manager knows whose it is. */
function Whose({ email }: { email: string }) {
  return (
    <input
      type="text"
      autoComplete="username"
      value={email}
      readOnly
      tabIndex={-1}
      aria-hidden="true"
      className="sr-only"
    />
  );
}

function Problem({ state }: { state: WayState }) {
  if (!state.error) return null;
  return (
    <Alert tone="danger" role="alert" id="way-error">
      {state.error}
    </Alert>
  );
}

function PasswordDialog({ on, email }: { on: boolean; email: string }) {
  const title = on ? "Change your password" : "Add a password";
  return (
    <Dialog title={title} trigger={{ label: on ? "Change password" : "Add a password" }}>
      {(close) => <PasswordForm on={on} email={email} title={title} close={close} />}
    </Dialog>
  );
}

function PasswordForm({
  on,
  email,
  title,
  close,
}: {
  on: boolean;
  email: string;
  title: string;
  close: () => void;
}) {
  const { state, pending, form } = useFormAction<WayState>(savePassword, { onDone: close });
  const invalid = state.field === "password";
  return (
    <form {...form} className="flex flex-col gap-4" aria-label={title}>
      <Problem state={state} />
      {on ? (
        <p className="text-sm text-text-2">You&apos;ll be signed out everywhere but here.</p>
      ) : null}
      <Whose email={email} />
      {on ? <CurrentPassword state={state} /> : null}
      <Field id="new-password" label="New password" help="At least 12 characters.">
        <Input
          id="new-password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
          aria-invalid={invalid ? true : undefined}
          aria-describedby={invalid ? "way-error new-password-help" : "new-password-help"}
        />
      </Field>
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : on ? "Change password" : "Add password"}
        </Button>
      </ModalButtons>
    </form>
  );
}

function RemoveDialog({
  way,
  email,
  takes,
}: {
  way: SignInWay;
  email: string;
  takes: readonly SignInWay[];
}) {
  const title = way === "password" ? "Remove your password" : `Remove ${TITLES[way]}`;
  return (
    <Dialog
      title={title}
      trigger={{
        danger: true,
        label: (
          <>
            Remove<span className="sr-only"> {TITLES[way]}</span>
          </>
        ),
      }}
    >
      {(close) => <RemoveForm way={way} email={email} takes={takes} title={title} close={close} />}
    </Dialog>
  );
}

function RemoveForm({
  way,
  email,
  takes,
  title,
  close,
}: {
  way: SignInWay;
  email: string;
  takes: readonly SignInWay[];
  title: string;
  close: () => void;
}) {
  const { state, pending, form } = useFormAction<WayState>(removeWay, { onDone: close });
  return (
    <form {...form} className="flex flex-col gap-4" aria-label={title}>
      <Problem state={state} />
      <input type="hidden" name="way" value={way} />
      <p id="remove-way" className="text-sm text-text-2">
        {way === "password"
          ? "You won't be able to sign in with a password any more."
          : `You won't be able to sign in with ${TITLES[way]} any more. Your ${TITLES[way]} account itself stays as it is.`}{" "}
        {takes.map(
          (other) =>
            `${TITLES[other]} goes with it, since it never told us that this email address is yours. `,
        )}
        You&apos;ll be signed out everywhere but here.
      </p>
      {way === "password" ? (
        <>
          <Whose email={email} />
          <CurrentPassword state={state} />
        </>
      ) : null}
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" variant="danger" pending={pending} aria-describedby="remove-way">
          {pending ? "Removing…" : "Remove"}
        </Button>
      </ModalButtons>
    </form>
  );
}
