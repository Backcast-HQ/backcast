"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { MessagePanel } from "../message-panel.tsx";
import { usePageForm } from "../use-page-form.ts";
import { forgotPassword, type ForgotState } from "./actions.ts";

/** `next` asks an organization's sign-in again, once they can sign in to their own account. */
export function ForgotForm({ next }: { next?: string }) {
  const { state, pending, form } = usePageForm<ForgotState>(forgotPassword);
  if (state.asked) {
    return (
      <MessagePanel id="check-email" title="Check your email">
        <p>
          If <strong className="break-all">{state.asked}</strong> has an account here, we&apos;ve
          sent it a link to set a new password. The link works once, for 30 minutes.
        </p>
        <p className="text-muted">
          No email after a few minutes? Check spam, and that it&apos;s the address you signed up
          with.
        </p>
      </MessagePanel>
    );
  }
  return (
    <form {...form} className="flex flex-col gap-4">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
        </Alert>
      ) : null}
      <Field id="email" label="Email">
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email}
          aria-invalid={state.field === "email" ? true : undefined}
          aria-describedby={state.field === "email" ? "form-error" : undefined}
        />
      </Field>
      <Button type="submit" size="lg" pending={pending} className="mt-1 w-full">
        {pending ? "Sending…" : "Email me a link"}
      </Button>
    </form>
  );
}
