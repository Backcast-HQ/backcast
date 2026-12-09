"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState, useEffect, useRef, useState } from "react";
import { createKey, type NewKeyState } from "../app/(app)/w/[slug]/settings/api-keys/actions.ts";
import { ALL_CLIENTS } from "../lib/api-key-forms.ts";

const SELECT =
  "h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none aria-invalid:border-danger";

/**
 * Makes an API key. A server action does the work, so it submits without JavaScript too. The new
 * key's token comes back in the action's answer only, is shown once with a copy button, and is
 * gone once the person is done with it or leaves the page.
 */
export function ApiKeyForm({
  slug,
  clients,
}: {
  slug: string;
  clients: readonly { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<NewKeyState, FormData>(createKey, {});
  // Each answer starts the fields afresh (React resets the form after an action anyway).
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (state !== seen) {
    setSeen(state);
    setRound((r) => r + 1);
  }
  return (
    <div className="flex flex-col gap-4">
      {state.token ? (
        <NewToken key={`token-${round}`} name={state.made ?? ""} token={state.token} />
      ) : null}
      <KeyFields
        key={`form-${round}`}
        slug={slug}
        clients={clients}
        state={state}
        action={action}
        pending={pending}
      />
    </div>
  );
}

function KeyFields({
  slug,
  clients,
  state,
  action,
  pending,
}: {
  slug: string;
  clients: readonly { id: string; name: string }[];
  state: NewKeyState;
  action: (form: FormData) => void;
  pending: boolean;
}) {
  // After an error, start from what was picked. A client no longer on offer starts at no choice,
  // never at "All clients", so a retry can't quietly widen the key.
  const [scope, setScope] = useState<string>(() => {
    if (state.scope === undefined || state.scope === ALL_CLIENTS) return ALL_CLIENTS;
    return clients.some((c) => c.id === state.scope) ? state.scope : "";
  });
  const [visibility, setVisibility] = useState<"client" | "internal">(state.visibility ?? "client");
  const invalid = (field: NewKeyState["field"]) =>
    state.field === field
      ? { "aria-invalid": true as const, "aria-describedby": "key-form-error" }
      : {};
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4" aria-label="Make an API key">
      {state.error ? (
        <Alert tone="danger" role="alert" id="key-form-error">
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <Field id="key-name" label="Name" help="Say where it's used, such as “Looker Studio”.">
        <Input
          id="key-name"
          name="name"
          required
          maxLength={200}
          autoComplete="off"
          defaultValue={state.name}
          aria-describedby="key-name-help"
          {...invalid("name")}
        />
      </Field>
      <Field
        id="key-scope"
        label="Can read"
        help="A key for one client can query only that client."
      >
        <select
          id="key-scope"
          name="scope"
          value={scope}
          onChange={(e) => setScope(e.target.value)}
          className={SELECT}
          aria-describedby="key-scope-help"
          required
          {...invalid("scope")}
        >
          {scope === "" ? (
            <option value="" disabled>
              Pick what it can read
            </option>
          ) : null}
          <option value={ALL_CLIENTS}>All clients</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      {scope === ALL_CLIENTS ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-medium">Targets it sees</legend>
          <Choice
            value="client"
            checked={visibility === "client"}
            onPick={setVisibility}
            label="Shared with the client"
            help="Only the targets agreed with the client. Safe for anything a client sees."
          />
          <Choice
            value="internal"
            checked={visibility === "internal"}
            onPick={setVisibility}
            label="Internal too"
            help="Also the team's own targets: stretch numbers, pacing, margins."
          />
          {visibility === "internal" ? (
            <Alert tone="warning" id="key-internal-warning">
              <strong className="font-semibold">This key returns internal targets.</strong> Never
              use it in a dashboard, report or tool a client can see.
            </Alert>
          ) : null}
        </fieldset>
      ) : scope ? (
        <p className="text-xs text-muted">
          A key for one client only sees targets shared with the client.
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">
          {pending ? "Making key…" : "Make key"}
        </Button>
      </div>
    </form>
  );
}

function Choice({
  value,
  checked,
  onPick,
  label,
  help,
}: {
  value: "client" | "internal";
  checked: boolean;
  onPick: (v: "client" | "internal") => void;
  label: string;
  help: string;
}) {
  const id = `key-visibility-${value}`;
  return (
    <div className="flex items-start gap-2.5">
      <input
        type="radio"
        id={id}
        name="visibility"
        value={value}
        checked={checked}
        onChange={() => onPick(value)}
        aria-describedby={`${id}-help`}
        className="mt-0.5 size-4 shrink-0 accent-action"
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <span id={`${id}-help`} className="text-xs text-muted">
          {help}
        </span>
      </div>
    </div>
  );
}

/** The new key, shown once. */
function NewToken({ name, token }: { name: string; token: string }) {
  const [copied, setCopied] = useState(false);
  const [done, setDone] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  if (done) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section
      aria-labelledby="new-key-heading"
      className="flex flex-col gap-3 rounded-[10px] border border-info-border bg-info-bg px-3.5 py-3 text-info-text"
    >
      <h3 id="new-key-heading" ref={heading} tabIndex={-1} className="text-sm font-semibold">
        Copy “{name}” now
      </h3>
      <p className="text-sm">
        This is the only time the key is shown. Only a hash of it is stored, so it can&apos;t be
        shown again. If it&apos;s lost, revoke it and make another.
      </p>
      <code
        data-testid="new-key-token"
        className="block rounded-md border border-border bg-surface px-3 py-2 font-mono text-[13px] break-all text-text select-all"
      >
        {token}
      </code>
      <div className="flex flex-wrap items-center gap-2.5">
        <Button variant="secondary" size="sm" onClick={copy}>
          {copied ? "Copied" : "Copy key"}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDone(true)}>
          Done
        </Button>
        <span role="status" className="text-xs">
          {copied ? "Copied to the clipboard." : ""}
        </span>
      </div>
    </section>
  );
}
