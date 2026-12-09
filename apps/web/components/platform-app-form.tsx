"use client";

import type { PlatformAppKind } from "@backcast/db";
import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState } from "react";
import { addApp, type NewAppState } from "../app/(app)/w/[slug]/settings/apps/actions.ts";
import { APP_KINDS, type AppField } from "../lib/platform-app-forms.ts";

/**
 * Adds one kind of platform app. A server action does the work, so it submits without JavaScript
 * too. The secret field is a password input, never filled back after an error.
 */
export function PlatformAppForm({ slug, kind }: { slug: string; kind: PlatformAppKind }) {
  const [state, action, pending] = useActionState<NewAppState, FormData>(addApp, {});
  const copy = APP_KINDS[kind];
  const id = (field: string) => `${kind}-${field}`;
  const errorId = id("error");
  const invalid = (field: AppField) =>
    state.field === field ? { "aria-invalid": true as const } : {};
  const described = (field: AppField, help?: boolean) =>
    [state.field === field ? errorId : null, help ? `${id(field)}-help` : null]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <form
      action={action}
      className="flex max-w-xl flex-col gap-4"
      aria-label={`Add a ${copy.noun}`}
    >
      {state.error ? (
        <Alert tone="danger" role="alert" id={errorId}>
          {state.error}
        </Alert>
      ) : state.added ? (
        <Alert tone="info" role="status">
          Added “{state.added}”.
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="kind" value={kind} />
      <Field id={id("label")} label="Name" help="Say which brands or manager account it's for.">
        <Input
          id={id("label")}
          name="label"
          required
          maxLength={100}
          autoComplete="off"
          defaultValue={state.error ? state.label : undefined}
          aria-describedby={described("label", true)}
          {...invalid("label")}
        />
      </Field>
      {copy.clientIdLabel ? (
        <Field id={id("clientId")} label={copy.clientIdLabel}>
          <Input
            id={id("clientId")}
            name="clientId"
            required
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            defaultValue={state.error ? state.clientId : undefined}
            aria-describedby={described("clientId")}
            {...invalid("clientId")}
          />
        </Field>
      ) : null}
      <Field id={id("secret")} label={copy.secretLabel}>
        <Input
          id={id("secret")}
          name="secret"
          type="password"
          required
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={described("secret")}
          {...invalid("secret")}
        />
      </Field>
      <div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Adding…" : `Add ${copy.noun}`}
        </Button>
      </div>
    </form>
  );
}
