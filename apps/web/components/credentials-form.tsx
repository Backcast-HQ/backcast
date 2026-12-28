"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { type ReactNode } from "react";
import {
  addLoginAction,
  type ConnectFormState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";
import { addWorkspaceLoginAction } from "../app/(app)/w/[slug]/settings/integrations/actions.ts";
import type { CredentialField } from "../lib/connect.ts";
import { useFormAction } from "../lib/use-action.ts";

/**
 * Pasted credentials for one platform. Secrets are password fields that never get a value back
 * from the server: after a failed try they're empty again, and only the other fields are refilled.
 * A platform with an older way to connect keeps its fields behind a disclosure: filling them in
 * uses them instead of the main way's. Where the person can sign in instead, the whole form waits
 * behind "Paste credentials instead", opened again by a failed try so its error shows. Without a
 * brand, it adds a workspace login from Integrations, whose accounts are then mapped to brands.
 */
export function CredentialsForm({
  slug,
  brandId,
  provider,
  fields,
  olderChoice,
  collapsed = false,
  children,
}: {
  slug: string;
  /** The brand being connected; absent on Integrations, which adds a workspace login. */
  brandId?: string | undefined;
  provider: string;
  fields: readonly CredentialField[];
  olderChoice?: string | undefined;
  /** Signing in is offered above: the form starts closed behind a disclosure. */
  collapsed?: boolean;
  /** What to paste and where to find it, shown above the fields. */
  children?: ReactNode;
}) {
  const {
    state,
    pending,
    form: sends,
  } = useFormAction<ConnectFormState>(
    brandId === undefined ? addWorkspaceLoginAction : addLoginAction,
  );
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
  const form = (
    <form {...sends} className="flex flex-col gap-4" autoComplete="off">
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      {brandId === undefined ? null : <input type="hidden" name="brandId" value={brandId} />}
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
      <Button type="submit" pending={pending} className="sm:self-start">
        {pending ? "Checking…" : "Check and continue"}
      </Button>
    </form>
  );
  if (!collapsed) {
    return (
      <>
        {children}
        {form}
      </>
    );
  }
  return (
    // Left as the person set it, except that a failed try opens it to show why.
    <details open={Boolean(state.error)} className="rounded-lg border border-border">
      <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-medium hover:bg-canvas">
        Paste credentials instead
      </summary>
      <div className="flex flex-col gap-4 border-t border-sunken px-4 py-4">
        {children}
        {form}
      </div>
    </details>
  );
}
