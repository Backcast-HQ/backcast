"use client";

import type { ConfirmView, ResetView } from "@backcast/auth";
import { Alert, Button, Field, Input } from "@backcast/ui";
import Link from "next/link";
import { useState, useTransition } from "react";
import { MessagePanel } from "../message-panel.tsx";
import { CheckingLink, ResetForm, UnopenedLink } from "../reset-password/reset-form.tsx";
import { useLink } from "../use-link.ts";
import { usePageForm } from "../use-page-form.ts";
import {
  confirmAddress,
  openConfirmation,
  openDisowned,
  setOwnPassword,
  type ConfirmState,
} from "./actions.ts";

/** Takes the link's secret from the address, and shows what it's for. */
export function OpenedConfirmation({ next }: { next: string }) {
  const { token, opened } = useLink(openConfirmation);
  if (opened === undefined) return <CheckingLink />;
  if (opened === "failed") return <UnopenedLink />;
  if (!opened) return <SpentLink />;
  return <ConfirmForm token={token} view={opened} next={next} />;
}

function SpentLink() {
  return (
    <MessagePanel id="dead-link" title="There's nothing to confirm with this link">
      <p>
        The address may be confirmed already, or the link has run out. Sign in with your password:
        if it still needs confirming, we&apos;ll send a new link.
      </p>
      <p>
        <Link href="/sign-in" className="font-semibold text-action underline underline-offset-2">
          Go to sign in
        </Link>
      </p>
    </MessagePanel>
  );
}

function ConfirmForm({ token, view, next }: { token: string; view: ConfirmView; next: string }) {
  const { state, pending, form } = usePageForm<ConfirmState>(confirmAddress);
  const [disowned, setDisowned] = useState<ResetView | "failed" | null>();
  const [opening, start] = useTransition();
  if (state.expired || disowned === null) return <SpentLink />;
  if (disowned === "failed") return <UnopenedLink />;
  if (disowned) {
    return (
      <>
        <MessagePanel id="own-password" title="The account is yours to have">
          <p>
            You opened a link sent to this address. Set a password of your own to use the account.
            If you don&apos;t want it, close this page: nobody can use it.
          </p>
        </MessagePanel>
        <ResetForm token={token} view={disowned} action={setOwnPassword} />
      </>
    );
  }
  const made = new Date(view.madeAt).toLocaleDateString("en-US", {
    dateStyle: "long",
    timeZone: "UTC",
  });
  return (
    <>
      <p className="text-sm">
        Someone, hopefully you, made a Backcast account for{" "}
        <strong className="break-all">{view.email}</strong> on {made}. Enter the password you chose,
        to confirm the address and sign in.
      </p>
      <form {...form} className="flex flex-col gap-4">
        {state.error ? (
          <Alert tone="danger" role="alert" id="form-error">
            {state.error}
          </Alert>
        ) : null}
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="next" value={next} />
        {/* So a password manager knows whose it is. */}
        <input
          type="text"
          autoComplete="username"
          value={view.email}
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
        <Field
          id="password"
          label="Password"
          help="Only if you chose it yourself. Never one that someone gave you."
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
              state.field === "password" ? "form-error password-help" : "password-help"
            }
          />
        </Field>
        <Button type="submit" size="lg" pending={pending} className="w-full">
          {pending ? "Confirming…" : "Confirm and sign in"}
        </Button>
      </form>
      <Button
        variant="secondary"
        size="lg"
        pending={opening}
        className="h-auto min-h-12 w-full py-2 whitespace-normal"
        onClick={() =>
          start(async () => setDisowned(await openDisowned(token).catch(() => "failed" as const)))
        }
      >
        I didn&apos;t make this account, or don&apos;t remember the password
      </Button>
    </>
  );
}
