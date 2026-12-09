"use client";

import type { PlatformAppKind } from "@backcast/db";
import { Alert, Button, Field, Input } from "@backcast/ui";
import {
  createContext,
  useActionState,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  addApp,
  editApp,
  removeApp,
  type EditAppState,
  type NewAppState,
} from "../app/(app)/w/[slug]/settings/apps/actions.ts";
import { APP_KINDS, type AppField } from "../lib/platform-app-forms.ts";

const Announce = createContext<(message: string) => void>(() => {});

/**
 * One polite status region for the whole Apps page, so what happened is read out even when the
 * row it happened to is gone (a removed app). Saying the same thing twice is read twice.
 */
export function AppsAnnouncer({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const announce = useCallback((next: string) => {
    setMessage("");
    requestAnimationFrame(() => setMessage(next));
  }, []);
  return (
    <Announce value={announce}>
      {children}
      <p role="status" className="sr-only">
        {message}
      </p>
    </Announce>
  );
}

/**
 * A modal <dialog> opened by a button: focus stays inside, Escape closes it, and closing returns
 * focus to the button. `children` gets a function that closes it.
 */
function Modal({
  trigger,
  title,
  children,
}: {
  trigger: (open: () => void) => ReactNode;
  title: string;
  children: (close: () => void) => ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Mounted only while open, so each opening starts with a fresh form.
  const [open, setOpen] = useState(false);
  const close = () => dialog.current?.close();
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  return (
    <>
      {trigger(() => setOpen(true))}
      {open ? (
        <dialog
          ref={dialog}
          aria-labelledby={titleId}
          onClose={() => setOpen(false)}
          onClick={(e) => {
            // A click on the backdrop (the dialog itself, outside the panel) closes it.
            if (e.target === dialog.current) close();
          }}
          className="m-auto w-[min(480px,calc(100vw-32px))] max-w-none rounded-lg border border-border bg-surface p-0 text-text backdrop:bg-black/50"
        >
          <div className="flex flex-col gap-4 p-5">
            <h2 id={titleId} className="font-display text-lg font-bold">
              {title}
            </h2>
            {children(close)}
          </div>
        </dialog>
      ) : null}
    </>
  );
}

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

/** Adds one kind of app, in a dialog that closes once it's added. */
export function AddAppButton({ slug, kind }: { slug: string; kind: PlatformAppKind }) {
  const copy = APP_KINDS[kind];
  const announce = useContext(Announce);
  return (
    <>
      <Modal
        title={`Add a ${copy.noun}`}
        trigger={(open) => (
          <Button variant="secondary" size="sm" onClick={open}>
            Add a {copy.noun}
          </Button>
        )}
      >
        {(close) => (
          <AddForm
            slug={slug}
            kind={kind}
            onAdded={(label) => {
              announce(`Added “${label}”.`);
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
    <form action={action} className="flex flex-col gap-4" aria-label={`Add a ${copy.noun}`}>
      <p className="text-sm text-text-2">{copy.help}</p>
      {state.error ? (
        <Alert tone="danger" role="alert" id={errorId}>
          {state.error}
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
      <DialogButtons onCancel={onCancel}>
        <Button type="submit" disabled={pending}>
          {pending ? "Adding…" : `Add ${copy.noun}`}
        </Button>
      </DialogButtons>
    </form>
  );
}

/** Renames an app or replaces its secret, in a dialog. */
export function EditAppButton({
  slug,
  app,
}: {
  slug: string;
  app: { id: string; kind: PlatformAppKind; label: string; clientId: string | null };
}) {
  const announce = useContext(Announce);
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
              announce(`Saved “${label}”.`);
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
  app: { id: string; kind: PlatformAppKind; label: string; clientId: string | null };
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
      {app.clientId && copy.clientIdLabel ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-semibold">{copy.clientIdLabel}</p>
          <p className="font-mono text-sm break-all text-text-2">{app.clientId}</p>
          <p className="text-xs text-muted">
            A different {copy.clientIdLabel} is a different app: add it as a new one.
          </p>
        </div>
      ) : null}
      <Field
        id={id("secret")}
        label={`New ${copy.secretLabel.toLowerCase()}`}
        help="Leave blank to keep the current one. Replace it after rotating it on the platform."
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
      <DialogButtons onCancel={onCancel}>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </DialogButtons>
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
  const announce = useContext(Announce);
  // The row goes once it's removed, dialog and button with it: close the dialog, say so, and put
  // focus on the card once the row has gone.
  const remove = (close: () => void) => async (form: FormData) => {
    await removeApp(form);
    close();
    announce(`Removed “${app.label}”.`);
    // A retired developer token is listed on the Google card.
    const card = app.kind === "google-ads" ? "google" : app.kind;
    setTimeout(() => document.getElementById(`${card}-heading`)?.focus(), 50);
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
            Accounts already connected through it keep syncing, but nobody can sign in through it
            again.
            {app.kind === "shopify"
              ? " Its privacy webhooks address stops working, so remove it only once no store in this workspace uses it."
              : ""}
          </p>
          <DialogButtons onCancel={close}>
            <Button type="submit" variant="danger" aria-describedby={descId}>
              Remove app
            </Button>
          </DialogButtons>
        </form>
      )}
    </Modal>
  );
}

function DialogButtons({ onCancel, children }: { onCancel: () => void; children: ReactNode }) {
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <Button type="button" variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      {children}
    </div>
  );
}
