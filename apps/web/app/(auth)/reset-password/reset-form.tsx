"use client";

import type { ResetView } from "@backcast/auth";
import { Alert, Button, Field, Input } from "@backcast/ui";
import Link from "next/link";
import { WAY_NAMES } from "../../../lib/way-names.ts";
import { MessagePanel } from "../message-panel.tsx";
import { TakeOver } from "../take-over.tsx";
import { useLink } from "../use-link.ts";
import { usePageForm } from "../use-page-form.ts";
import { openReset, resetPassword, type ResetState } from "./actions.ts";

const PROVIDERS = new Intl.ListFormat("en-US");

/** Takes the link's secret from the address, and shows what it's for. */
export function OpenedReset() {
  const { token, opened } = useLink(openReset);
  if (opened === undefined) return <CheckingLink />;
  if (opened === "failed") return <UnopenedLink />;
  if (!opened) return <DeadLink />;
  return <ResetForm token={token} view={opened} />;
}

/** The link may be fine: it couldn't be checked. */
export function UnopenedLink() {
  return (
    <MessagePanel id="unopened-link" title="We couldn't open your link">
      <p>Something went wrong on our side. Open the link from the email again.</p>
    </MessagePanel>
  );
}

export function CheckingLink() {
  return (
    <>
      <p role="status" className="text-sm text-text-2">
        Checking your link…
      </p>
      <noscript>
        <p className="text-sm">Turn on JavaScript for this site to open the link.</p>
      </noscript>
    </>
  );
}

function DeadLink() {
  return (
    <MessagePanel id="dead-link" title="That link doesn't work any more">
      <p>A link works once, for 30 minutes. Ask for a new one and use the newest email.</p>
      <p>
        <Link
          href="/forgot-password"
          className="font-semibold text-action underline underline-offset-2"
        >
          Send me a new link
        </Link>
      </p>
    </MessagePanel>
  );
}

/** Sets a new password with a link's secret. */
export function ResetForm({
  token,
  view,
  action = resetPassword,
}: {
  token: string;
  view: ResetView;
  /** For another kind of link: what sets the password with it. */
  action?: (prev: ResetState, form: FormData) => Promise<ResetState>;
}) {
  const { state, pending, form } = usePageForm<ResetState>(action);
  if (state.expired) return <DeadLink />;
  return (
    <form {...form} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="token" value={token} />
      <p className="text-sm">
        For <strong className="break-all">{view.email}</strong>. You&apos;ll be signed out
        everywhere, and then sign in with the new password.
      </p>
      {view.takeOver ? <TakeOver left={view.takeOver} /> : null}
      {view.removes.length > 0 ? (
        <p className="text-sm text-text-2" data-testid="removes">
          Signing in with {PROVIDERS.format(view.removes.map((way) => WAY_NAMES[way]))} will stop
          working, because we were never told that the account there is yours. If it is, you can add
          it again.
        </p>
      ) : null}
      {/* So a password manager saves it for the right account. */}
      <input
        type="text"
        autoComplete="username"
        value={view.email}
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />
      <Field id="password" label="New password" help="At least 12 characters.">
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
          aria-invalid={state.field === "password" ? true : undefined}
          aria-describedby={
            state.field === "password" ? "form-error password-help" : "password-help"
          }
        />
      </Field>
      <Button type="submit" size="lg" pending={pending} className="mt-1 w-full">
        {pending ? "Setting your password…" : "Set password"}
      </Button>
    </form>
  );
}
