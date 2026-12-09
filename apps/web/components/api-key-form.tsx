"use client";

import { Alert, Badge, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createKey, type NewKeyState } from "../app/(app)/w/[slug]/settings/api-keys/actions.ts";
import { ALL_BRANDS } from "../lib/api-key-forms.ts";

const SELECT =
  "h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none aria-invalid:border-danger";

interface NewKeys {
  ids: ReadonlySet<string>;
  add: (keyId: string) => void;
}

const NewKeysContext = createContext<NewKeys>({ ids: new Set(), add: () => {} });

/**
 * Remembers the keys made since the page was opened, so the list can mark them "New". Client
 * state only: a reload forgets them, as it should.
 */
export function NewKeysProvider({ children }: { children: ReactNode }) {
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());
  const add = (keyId: string) => setIds((prev) => new Set(prev).add(keyId));
  return <NewKeysContext value={{ ids, add }}>{children}</NewKeysContext>;
}

/** "New", on a key made since the page was opened. */
export function NewKeyBadge({ keyId }: { keyId: string }) {
  const { ids } = useContext(NewKeysContext);
  return ids.has(keyId) ? <Badge tone="info">New</Badge> : null;
}

interface Made {
  name: string;
  keyId: string;
  token: string;
}

/**
 * "Make a key": a dialog with the form. Once the key is made the same dialog shows it, once, with
 * a copy button; closing it puts the token away for good and moves focus to the new key in the
 * list, marked "New".
 */
export function MakeKeyButton({
  slug,
  brands,
}: {
  slug: string;
  brands: readonly { id: string; name: string }[];
}) {
  const newKeys = useContext(NewKeysContext);
  const [made, setMade] = useState<Made | null>(null);
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title={made ? "Copy your key now" : "Make an API key"}
      // Closing while the key is being made would drop the only answer with its token, and once
      // it shows, a stray Escape or click outside mustn't lose it: only Done closes it then.
      locked={sending || made !== null}
      onClosed={() => {
        if (made) {
          const keyId = made.keyId;
          // The list has the key by now: the action refreshed the page behind the dialog.
          requestAnimationFrame(() => document.getElementById(`key-${keyId}-name`)?.focus());
        }
        setMade(null);
        setSending(false);
      }}
      trigger={(open) => (
        <Button size="sm" onClick={open}>
          Make a key
        </Button>
      )}
    >
      {(close) =>
        made ? (
          <NewToken made={made} onDone={close} />
        ) : (
          <KeyForm
            slug={slug}
            brands={brands}
            onCancel={close}
            onSending={setSending}
            onMade={(m) => {
              newKeys.add(m.keyId);
              setMade(m);
            }}
          />
        )
      }
    </Modal>
  );
}

/**
 * Makes an API key through a server action. The token comes back in the action's answer only
 * and goes straight up to the dialog.
 */
function KeyForm({
  slug,
  brands,
  onCancel,
  onSending,
  onMade,
}: {
  slug: string;
  brands: readonly { id: string; name: string }[];
  onCancel: () => void;
  onSending: (sending: boolean) => void;
  onMade: (made: Made) => void;
}) {
  const [state, action, pending] = useActionState<NewKeyState, FormData>(createKey, {});
  useEffect(() => {
    onSending(pending);
  }, [pending]);
  // Each answer starts the fields afresh from it (React resets the form after an action anyway).
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (state !== seen) {
    setSeen(state);
    setRound((r) => r + 1);
  }
  useEffect(() => {
    if (state.token && state.keyId) {
      onMade({ name: state.made ?? "", keyId: state.keyId, token: state.token });
    }
    // Only a new answer reports a key, never a new onMade.
  }, [state]);
  return (
    <KeyFields
      key={round}
      slug={slug}
      brands={brands}
      state={state}
      action={action}
      pending={pending}
      onCancel={onCancel}
    />
  );
}

function KeyFields({
  slug,
  brands,
  state,
  action,
  pending,
  onCancel,
}: {
  slug: string;
  brands: readonly { id: string; name: string }[];
  state: NewKeyState;
  action: (form: FormData) => void;
  pending: boolean;
  onCancel: () => void;
}) {
  // After an error, start from what was picked. A brand no longer on offer starts at no choice,
  // never at "All brands", so a retry can't quietly widen the key.
  const [scope, setScope] = useState<string>(() => {
    if (state.scope === undefined || state.scope === ALL_BRANDS) return ALL_BRANDS;
    return brands.some((c) => c.id === state.scope) ? state.scope : "";
  });
  const [visibility, setVisibility] = useState<"shared" | "internal">(state.visibility ?? "shared");
  const invalid = (field: NewKeyState["field"]) =>
    state.field === field
      ? { "aria-invalid": true as const, "aria-describedby": "key-form-error" }
      : {};
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="Make an API key">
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
      <Field id="key-scope" label="Can read" help="A key for one brand can query only that brand.">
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
          <option value={ALL_BRANDS}>All brands</option>
          {brands.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      {scope === ALL_BRANDS ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-medium">Targets it sees</legend>
          <Choice
            value="shared"
            checked={visibility === "shared"}
            onPick={setVisibility}
            label="Shared targets only"
            help="Only targets marked Shared. Safe for anything people outside your team see."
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
              use it in a dashboard, report or tool people outside your team can see.
            </Alert>
          ) : null}
        </fieldset>
      ) : scope ? (
        <p className="text-xs text-muted">A key for one brand only sees shared targets.</p>
      ) : null}
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Making key…" : "Make key"}
        </Button>
      </ModalButtons>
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
  value: "shared" | "internal";
  checked: boolean;
  onPick: (v: "shared" | "internal") => void;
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

/** The new key, shown once, with Copy and Done. */
function NewToken({ made, onDone }: { made: Made; onDone: () => void }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copyButton = useRef<HTMLButtonElement>(null);
  // The form that had focus is gone: start on Copy, the next thing to do.
  useEffect(() => copyButton.current?.focus(), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made.token);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-2">
        “<span className="font-semibold text-text">{made.name}</span>” is ready. This is the only
        time its key is shown: only a hash of it is stored. If it&apos;s lost, revoke it and make
        another.
      </p>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium">Your key</span>
        <code
          data-testid="new-key-token"
          className="block rounded-md border border-border-strong bg-sunken px-3 py-2.5 font-mono text-[13px] break-all text-text select-all"
        >
          {made.token}
        </code>
        <span role="status" className="min-h-4 text-xs text-muted">
          {copied === "yes"
            ? "Copied to the clipboard."
            : copied === "failed"
              ? "Couldn't copy. Select the key and copy it yourself."
              : ""}
        </span>
      </div>
      <ModalButtons>
        <Button variant="secondary" onClick={onDone}>
          Done
        </Button>
        <Button ref={copyButton} onClick={copy}>
          {copied === "yes" ? "Copied" : "Copy key"}
        </Button>
      </ModalButtons>
    </div>
  );
}
