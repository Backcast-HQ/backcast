"use client";

import type { PlatformAppKind } from "@backcast/db";
import { Alert, Button, Field, Input, Modal, ModalButtons, useToast } from "@backcast/ui";
import { useActionState, useEffect, useId } from "react";
import {
  addApp,
  editApp,
  removeApp,
  type EditAppState,
  type NewAppState,
} from "../app/(app)/w/[slug]/settings/integrations/actions.ts";
import { APP_KINDS, type AppField } from "../lib/platform-app-forms.ts";

function useFieldIds(prefix: string, errorField: AppField | undefined) {
  const id = (field: string) => `${prefix}-${field}`;
  const errorId = id("error");
  return {
    id,
    errorId,
    invalid: (field: AppField) => (errorField === field ? { "aria-invalid": true as const } : {}),
    described: (field: AppField, help?: boolean) =>
      [errorField === field ? errorId : null, help ? `${id(field)}-help` : null]
        .filter(Boolean)
        .join(" ") || undefined,
  };
}

/** Where to find a kind of app's ID and secret, with a link to read more where there is one. */
export function AppHelp({ kind }: { kind: PlatformAppKind }) {
  const copy = APP_KINDS[kind];
  return (
    <p className="text-sm text-text-2">
      {copy.help}
      {copy.helpLink ? (
        <>
          {" "}
          <a
            href={copy.helpLink.href}
            target="_blank"
            rel="noreferrer"
            className="text-action underline underline-offset-2"
          >
            {copy.helpLink.label}
          </a>
        </>
      ) : null}
    </p>
  );
}

/** "an" before an app's noun that starts with a vowel ("an Amazon app"), else "a". */
function article(noun: string): "a" | "an" {
  return /^[AEIOU]/i.test(noun) ? "an" : "a";
}

/** Adds one kind of app, in a dialog that closes once it's added. */
export function AddAppButton({ slug, kind }: { slug: string; kind: PlatformAppKind }) {
  const copy = APP_KINDS[kind];
  const toast = useToast();
  return (
    <>
      <Modal
        title={`Add ${article(copy.noun)} ${copy.noun}`}
        trigger={(open) => (
          <Button variant="secondary" size="sm" onClick={open}>
            Add {article(copy.noun)} {copy.noun}
          </Button>
        )}
      >
        {(close) => (
          <AddForm
            slug={slug}
            kind={kind}
            onAdded={(label) => {
              toast(`Added “${label}”.`);
              close();
            }}
            onCancel={close}
          />
        )}
      </Modal>
    </>
  );
}

function AddForm({
  slug,
  kind,
  onAdded,
  onCancel,
}: {
  slug: string;
  kind: PlatformAppKind;
  onAdded: (label: string) => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<NewAppState, FormData>(addApp, {});
  const copy = APP_KINDS[kind];
  const { id, errorId, invalid, described } = useFieldIds(`add-${kind}`, state.field);
  useEffect(() => {
    if (state.added) onAdded(state.added);
  }, [state]);
  return (
    <form
      action={action}
      className="flex flex-col gap-4"
      aria-label={`Add ${article(copy.noun)} ${copy.noun}`}
    >
      <AppHelp kind={kind} />
      {state.error ? (
        <Alert tone="danger" role="alert" id={errorId}>
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="kind" value={kind} />
      <Field id={id("label")} label="Name" help="Say which brands it's for.">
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
      {copy.token ? (
        <Field id={id("developerToken")} label={copy.token.label} help={copy.token.help}>
          <Input
            id={id("developerToken")}
            name="developerToken"
            type="password"
            required
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={described("developerToken", true)}
            {...invalid("developerToken")}
          />
        </Field>
      ) : null}
      <ModalButtons onCancel={onCancel}>
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : `Add ${copy.noun}`}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** Renames an app or replaces its secret, in a dialog. */
export function EditAppButton({
  slug,
  app,
}: {
  slug: string;
  app: { id: string; kind: PlatformAppKind; label: string; clientId: string };
}) {
  const toast = useToast();
  return (
    <>
      <Modal
        title={`Edit “${app.label}”`}
        trigger={(open) => (
          <Button variant="ghost" size="sm" onClick={open} aria-label={`Edit ${app.label}`}>
            Edit
          </Button>
        )}
      >
        {(close) => (
          <EditForm
            slug={slug}
            app={app}
            onSaved={(label) => {
              toast(`Saved “${label}”.`);
              close();
            }}
            onCancel={close}
          />
        )}
      </Modal>
    </>
  );
}

function EditForm({
  slug,
  app,
  onSaved,
  onCancel,
}: {
  slug: string;
  app: { id: string; kind: PlatformAppKind; label: string; clientId: string };
  onSaved: (label: string) => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState<EditAppState, FormData>(editApp, {});
  const copy = APP_KINDS[app.kind];
  const { id, errorId, invalid, described } = useFieldIds(`edit-${app.id}`, state.field);
  useEffect(() => {
    if (state.saved) onSaved(state.saved);
  }, [state]);
  return (
    <form action={action} className="flex flex-col gap-4" aria-label={`Edit ${app.label}`}>
      {state.error ? (
        <Alert tone="danger" role="alert" id={errorId}>
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="appId" value={app.id} />
      <Field id={id("label")} label="Name">
        <Input
          id={id("label")}
          name="label"
          required
          maxLength={100}
          autoComplete="off"
          defaultValue={state.error && state.label !== undefined ? state.label : app.label}
          aria-describedby={described("label")}
          {...invalid("label")}
        />
      </Field>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold">{copy.clientIdLabel}</p>
        <p className="font-mono text-sm break-all text-text-2">{app.clientId}</p>
        <p className="text-xs text-muted">
          A different {copy.clientIdLabel} is a different app: add it as a new one.
        </p>
      </div>
      <Field
        id={id("secret")}
        label={`New ${copy.secretLabel.toLowerCase()}`}
        help={
          copy.token
            ? `Leave both blank to keep the current ones. Replace them together, after rotating the secret on the platform.`
            : "Leave blank to keep the current one. Replace it after rotating it on the platform."
        }
      >
        <Input
          id={id("secret")}
          name="secret"
          type="password"
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
          aria-describedby={described("secret", true)}
          {...invalid("secret")}
        />
      </Field>
      {copy.token ? (
        <Field id={id("developerToken")} label={`New ${copy.token.label.toLowerCase()}`}>
          <Input
            id={id("developerToken")}
            name="developerToken"
            type="password"
            maxLength={200}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={described("developerToken")}
            {...invalid("developerToken")}
          />
        </Field>
      ) : null}
      <ModalButtons onCancel={onCancel}>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** Removes an app after a confirmation dialog that says what removing it means. */
export function RemoveAppButton({
  slug,
  app,
}: {
  slug: string;
  app: { id: string; kind: PlatformAppKind; label: string };
}) {
  const descId = useId();
  const toast = useToast();
  // The row goes once it's removed, dialog and button with it: close the dialog, say so, and put
  // focus on the card once the row has gone.
  const remove = (close: () => void) => async (form: FormData) => {
    await removeApp(form);
    close();
    toast(`Removed “${app.label}”.`);
    setTimeout(() => document.getElementById(`${app.kind}-heading`)?.focus(), 50);
  };
  return (
    <Modal
      title={`Remove “${app.label}”?`}
      trigger={(open) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={open}
          className="text-danger hover:bg-danger-bg"
          aria-label={`Remove ${app.label}`}
        >
          Remove
        </Button>
      )}
    >
      {(close) => (
        <form action={remove(close)} className="flex flex-col gap-4">
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="appId" value={app.id} />
          <p id={descId} className="text-sm text-text-2">
            {app.kind === "shopify"
              ? "Stores signed in through it stop syncing within the hour, as their tokens refresh with its secret, and its privacy webhooks address stops working. Remove it only once no store in this workspace uses it."
              : "Accounts already connected through it keep syncing, but nobody can sign in through it again."}
          </p>
          <ModalButtons onCancel={close}>
            <Button type="submit" variant="danger" aria-describedby={descId}>
              Remove app
            </Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}
