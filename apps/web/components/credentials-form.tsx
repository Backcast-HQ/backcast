"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState } from "react";
import {
  addLoginAction,
  type ConnectFormState,
} from "../app/(app)/w/[slug]/c/[clientId]/connections/new/actions.ts";
import type { CredentialField } from "../lib/connect.ts";

/**
 * Pasted credentials for one platform. Secrets are password fields that never get a value back
 * from the server: after a failed try they're empty again, and only the other fields are refilled.
 */
export function CredentialsForm({
  slug,
  clientId,
  provider,
  fields,
}: {
  slug: string;
  clientId: string;
  provider: string;
  fields: readonly CredentialField[];
}) {
  const [state, action, pending] = useActionState<ConnectFormState, FormData>(addLoginAction, {});
  return (
    <form action={action} className="flex flex-col gap-4" autoComplete="off">
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="clientId" value={clientId} />
      <input type="hidden" name="provider" value={provider} />
      {fields.map((f) => {
        const id = `field-${f.name}`;
        return (
          <Field
            key={f.name}
            id={id}
            label={f.optional ? `${f.label} (optional)` : f.label}
            help={f.help}
          >
            <Input
              id={id}
              name={f.name}
              type={f.secret ? "password" : "text"}
              required={!f.optional}
              // "off" is ignored on password inputs; "new-password" stops a saved Backcast password
              // being filled in, and the data attributes keep password managers out.
              autoComplete={f.secret ? "new-password" : "off"}
              data-1p-ignore
              data-lpignore="true"
              spellCheck={false}
              aria-describedby={f.help ? `${id}-help` : undefined}
              defaultValue={f.secret ? undefined : state.values?.[f.name]}
            />
          </Field>
        );
      })}
      <Button type="submit" disabled={pending} className="sm:self-start">
        {pending ? "Checking…" : "Check and continue"}
      </Button>
    </form>
  );
}
