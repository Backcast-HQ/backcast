"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState } from "react";
import {
  addLoginAction,
  type ConnectFormState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";
import type { CredentialField } from "../lib/connect.ts";

/**
 * Pasted credentials for one platform. Secrets are password fields that never get a value back
 * from the server: after a failed try they're empty again, and only the other fields are refilled.
 * A platform with an older way to connect keeps its fields behind a disclosure: filling them in
 * uses them instead of the main way's.
 */
export function CredentialsForm({
  slug,
  brandId,
  provider,
  fields,
  olderChoice,
}: {
  slug: string;
  brandId: string;
  provider: string;
  fields: readonly CredentialField[];
  olderChoice?: string | undefined;
}) {
  const [state, action, pending] = useActionState<ConnectFormState, FormData>(addLoginAction, {});
  const field = (f: CredentialField) => {
    const id = `field-${f.name}`;
    // A field of one of two ways is required only on the server, which knows which way was used.
    const optional = f.optional === true && f.choice === undefined;
    return (
      <Field
        key={f.name}
        id={id}
        label={optional ? `${f.label} (optional)` : f.label}
        help={f.help}
      >
        <Input
          id={id}
          name={f.name}
          type={f.secret ? "password" : "text"}
          required={!f.optional && f.choice === undefined}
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
  };
  const older = fields.filter((f) => f.choice === "older");
  return (
    <form action={action} className="flex flex-col gap-4" autoComplete="off">
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="provider" value={provider} />
      {fields.filter((f) => f.choice !== "older").map(field)}
      {older.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-text-2">
            {olderChoice ?? "Use another way to connect"}
          </summary>
          <div className="mt-3 flex flex-col gap-4">{older.map(field)}</div>
        </details>
      ) : null}
      <Button type="submit" disabled={pending} className="sm:self-start">
        {pending ? "Checking…" : "Check and continue"}
      </Button>
    </form>
  );
}
