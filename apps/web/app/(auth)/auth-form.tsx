"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import Link from "next/link";
import { useActionState } from "react";
import { signIn, signUp, type AuthField, type AuthFormState } from "./actions.ts";
import { LastUsed, lastUsedId } from "./last-used.tsx";
import { MessagePanel } from "./message-panel.tsx";

/** After a sign-up that must confirm its address: what happens next, in place of the form. */
function CheckEmail({ email }: { email: string }) {
  return (
    <MessagePanel id="check-email" title="Check your email">
      <p>
        We sent a link to <strong className="break-all">{email}</strong>. Follow it to confirm the
        address and finish creating your account.
      </p>
      <p className="text-muted">
        No email after a few minutes? Check spam, or sign in with your email and password and
        we&apos;ll send another link.
      </p>
    </MessagePanel>
  );
}

/**
 * The sign-in and sign-up form. A server action does the work, so it submits without JavaScript
 * too; with it, the button shows progress and errors appear without a reload.
 */
export function AuthForm({
  mode,
  next,
  email,
  setupCode = false,
}: {
  mode: "sign-in" | "sign-up";
  next?: string;
  /** Filled in to start with: the address an invitation was for. */
  email?: string;
  /** Sign-up asks for the install's setup code: only while it has no accounts yet. */
  setupCode?: boolean;
}) {
  const [state, action, pending] = useActionState<AuthFormState, FormData>(
    mode === "sign-in" ? signIn : signUp,
    {},
  );
  // Only the field an error is about is marked invalid, and described by the alert above, as well
  // as by its own help text if it has some.
  const invalid = (field: AuthField, help?: string) => {
    const describedBy = [state.field === field ? "form-error" : null, help].filter(Boolean);
    return {
      "aria-invalid": state.field === field ? true : undefined,
      "aria-describedby": describedBy.length > 0 ? describedBy.join(" ") : undefined,
    };
  };
  if (state.checkEmail) return <CheckEmail email={state.checkEmail} />;
  return (
    <form action={action} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
        </Alert>
      ) : null}
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {mode === "sign-up" && setupCode ? (
        <Field
          id="setup-code"
          label="Setup code"
          help="Printed in the web app's log when it started, as five groups of five letters and numbers."
        >
          <Input
            id="setup-code"
            name="setupCode"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            required
            maxLength={64}
            className="font-mono"
            {...invalid("setupCode", "setup-code-help")}
          />
        </Field>
      ) : null}
      {mode === "sign-up" ? (
        <Field id="name" label="Your name">
          <Input
            id="name"
            name="name"
            autoComplete="name"
            required
            maxLength={200}
            defaultValue={state.name}
            {...invalid("name")}
          />
        </Field>
      ) : null}
      <Field id="email" label="Email">
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email ?? email}
          {...invalid("email")}
        />
      </Field>
      <Field
        id="password"
        label="Password"
        help={mode === "sign-up" ? "At least 12 characters." : undefined}
      >
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          required
          minLength={mode === "sign-up" ? 12 : undefined}
          maxLength={128}
          {...invalid("password", mode === "sign-up" ? "password-help" : undefined)}
        />
      </Field>
      <LastUsed way="password" mark={mode === "sign-in"}>
        <Button
          type="submit"
          size="lg"
          pending={pending}
          className="mt-1 w-full"
          aria-describedby={lastUsedId("password")}
        >
          {mode === "sign-in"
            ? pending
              ? "Signing in…"
              : "Sign in"
            : pending
              ? "Creating account…"
              : "Create account"}
        </Button>
      </LastUsed>
      {mode === "sign-in" ? (
        <Link
          href="/forgot-password"
          className="self-center text-sm font-semibold text-action underline underline-offset-2"
        >
          Forgot your password?
        </Link>
      ) : null}
    </form>
  );
}
