"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState, useState } from "react";
import { continueWithEmail, type AuthFormState } from "./actions.ts";
import { AuthForm } from "./auth-form.tsx";

const LINK =
  "cursor-pointer self-center text-sm font-semibold text-action underline underline-offset-2";

/**
 * Signing in where a host offers identity providers (ADR 0064): the address first, which goes on to
 * its organization's own sign-in, or to a password. A password can be chosen outright: it's how an
 * owner gets in when that sign-in breaks, and how anyone reaches their other workspaces.
 */
export function EmailFirst({ next }: { next?: string }) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(continueWithEmail, {});
  const [password, setPassword] = useState(false);
  if (password || state.password) {
    return (
      <AuthForm
        mode="sign-in"
        {...(next ? { next } : {})}
        {...(state.email ? { email: state.email } : {})}
      />
    );
  }
  return (
    <>
      <form action={action} className="flex flex-col gap-4">
        {state.error ? (
          <Alert tone="danger" role="alert" id="form-error">
            {state.error}
          </Alert>
        ) : null}
        {next ? <input type="hidden" name="next" value={next} /> : null}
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
        <Button type="submit" size="lg" disabled={pending} className="mt-1 w-full">
          {pending ? "One moment…" : "Continue"}
        </Button>
      </form>
      <button type="button" className={LINK} onClick={() => setPassword(true)}>
        Sign in with a password
      </button>
    </>
  );
}
