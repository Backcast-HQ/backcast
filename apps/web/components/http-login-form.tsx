"use client";

import { Alert, Button, Field, Input, Select } from "@backcast/ui";
import { useActionState, useState, type ReactNode } from "react";
import {
  addHttpLoginAction,
  type HttpLoginState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";

type Preset = "none" | "bearer" | "basic" | "api_key" | "oauth2" | "custom";

const PRESETS: { value: Preset; label: string }[] = [
  { value: "none", label: "None: a public API" },
  { value: "bearer", label: "Bearer token" },
  { value: "basic", label: "User name and password (Basic)" },
  { value: "api_key", label: "API key" },
  { value: "oauth2", label: "OAuth2 client credentials" },
  { value: "custom", label: "Other named secrets" },
];

/** Secret inputs: never refilled, and kept away from password managers. */
function SecretInput({
  id,
  name,
  required = true,
}: {
  id: string;
  name: string;
  required?: boolean;
}) {
  return (
    <Input
      id={id}
      name={name}
      type="password"
      required={required}
      autoComplete="new-password"
      data-1p-ignore
      data-lpignore="true"
      spellCheck={false}
      aria-describedby={`${id}-help`}
    />
  );
}

/**
 * An HTTP request login (ADR 0027): the origin the API is on, and how it signs in. Each preset
 * asks for its secrets by name, and "Other named secrets" takes any names. Secrets are password
 * fields the server never fills back in; after a failed try only the other fields are refilled.
 */
export function HttpLoginForm({
  slug,
  brandId,
  provider,
  children,
}: {
  slug: string;
  brandId: string;
  provider: string;
  children?: ReactNode;
}) {
  const [state, action, pending] = useActionState<HttpLoginState, FormData>(addHttpLoginAction, {});
  const [preset, setPreset] = useState<Preset>(
    (state.values?.auth as Preset | undefined) ?? "bearer",
  );
  const [extra, setExtra] = useState(1);
  const needsOrigin = preset !== "none";
  return (
    <>
      {children}
      <form
        action={action}
        className="flex flex-col gap-4"
        autoComplete="off"
        aria-label="HTTP login"
      >
        {state.error ? (
          <Alert tone="danger" role="alert" id="form-error">
            {state.error}
          </Alert>
        ) : null}
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="brandId" value={brandId} />
        <input type="hidden" name="provider" value={provider} />
        <Field
          id="http-auth"
          label="How the API signs in"
          help="Each choice stores its secrets by name. The request refers to them, such as {{secret.token}}, and never holds them."
        >
          <Select
            id="http-auth"
            name="auth"
            value={preset}
            onChange={(e) => setPreset(e.target.value as Preset)}
            aria-describedby="http-auth-help"
          >
            {PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          id="http-origin"
          label={needsOrigin ? "API origin" : "API origin (optional)"}
          help="The https address the API is on, such as https://api.example.com. The secrets are only ever sent there, and requests on this login can only go there."
        >
          <Input
            id="http-origin"
            name="origin"
            type="text"
            inputMode="url"
            required={needsOrigin}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://api.example.com"
            defaultValue={state.values?.origin}
            aria-describedby="http-origin-help"
          />
        </Field>
        {preset === "bearer" ? (
          <Field id="http-token" label="Token" help="Stored as {{secret.token}}.">
            <SecretInput id="http-token" name="token" />
          </Field>
        ) : null}
        {preset === "basic" ? (
          <>
            <Field id="http-username" label="User name" help="Stored as {{secret.username}}.">
              <SecretInput id="http-username" name="username" />
            </Field>
            <Field
              id="http-password"
              label="Password (optional)"
              help="Stored as {{secret.password}}. {{secret.basic}} is the whole Basic header value made from both."
            >
              <SecretInput id="http-password" name="password" required={false} />
            </Field>
          </>
        ) : null}
        {preset === "api_key" ? (
          <Field
            id="http-api-key"
            label="API key"
            help="Stored as {{secret.api_key}}. Put it in the header or query parameter the API names, in the next step."
          >
            <SecretInput id="http-api-key" name="api_key" />
          </Field>
        ) : null}
        {preset === "oauth2" ? (
          <>
            <Field
              id="http-token-url"
              label="Token URL"
              help="Where Backcast asks for an access token, which may be on another host, such as https://auth.example.com/oauth/token."
            >
              <Input
                id="http-token-url"
                name="token_url"
                type="url"
                required
                autoComplete="off"
                spellCheck={false}
                defaultValue={state.values?.token_url}
                aria-describedby="http-token-url-help"
              />
            </Field>
            <Field id="http-client-id" label="Client ID" help="Stored as {{secret.client_id}}.">
              <SecretInput id="http-client-id" name="client_id" />
            </Field>
            <Field
              id="http-client-secret"
              label="Client secret"
              help="Stored as {{secret.client_secret}}."
            >
              <SecretInput id="http-client-secret" name="client_secret" />
            </Field>
            <Field
              id="http-scope"
              label="Scope (optional)"
              help="As the API names it, if it asks for one."
            >
              <Input
                id="http-scope"
                name="scope"
                autoComplete="off"
                spellCheck={false}
                defaultValue={state.values?.scope}
                aria-describedby="http-scope-help"
              />
            </Field>
            <Field
              id="http-client-auth"
              label="Send the client as"
              help="Each read gets a fresh token, used as {{secret.access_token}} and never stored."
            >
              <Select
                id="http-client-auth"
                name="client_auth"
                defaultValue={state.values?.client_auth || "basic"}
                aria-describedby="http-client-auth-help"
              >
                <option value="basic">A Basic Authorization header</option>
                <option value="body">Fields in the request body</option>
              </Select>
            </Field>
          </>
        ) : null}
        {preset === "custom" ? (
          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1 text-[13px] font-medium">Secrets</legend>
            <p className="text-xs text-muted">
              Name each one with lowercase letters, digits and _, such as account_key, and refer to
              it in the request as {"{{secret.account_key}}"}.
            </p>
            {Array.from({ length: extra }, (_, i) => (
              <div key={i} className="flex flex-col gap-2 sm:flex-row">
                <Field id={`secret-name-${i}`} label={`Secret ${i + 1} name`}>
                  <Input
                    id={`secret-name-${i}`}
                    name={`secret-name-${i}`}
                    required={i === 0}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </Field>
                <Field id={`secret-value-${i}`} label={`Secret ${i + 1} value`}>
                  <Input
                    id={`secret-value-${i}`}
                    name={`secret-value-${i}`}
                    type="password"
                    required={i === 0}
                    autoComplete="new-password"
                    data-1p-ignore
                    data-lpignore="true"
                    spellCheck={false}
                  />
                </Field>
              </div>
            ))}
            {extra < 10 ? (
              <Button
                type="button"
                variant="secondary"
                className="sm:self-start"
                onClick={() => setExtra((n) => n + 1)}
              >
                Add a secret
              </Button>
            ) : null}
          </fieldset>
        ) : null}
        <Button type="submit" disabled={pending} className="sm:self-start">
          {pending ? "Saving…" : "Save and continue"}
        </Button>
      </form>
    </>
  );
}
