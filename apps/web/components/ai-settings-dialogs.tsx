"use client";

import { LOCAL_PRESETS, PROVIDER_COPY, PROVIDERS, type Provider } from "@backcast/ai/catalog";
import { Alert, Button, Field, Icon, Input, Modal, ModalButtons, useToast } from "@backcast/ui";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import {
  removeAi,
  saveAi,
  testAi,
  type SaveState,
} from "../app/(app)/w/[slug]/settings/ai/actions.ts";
import type { AiField } from "../lib/ai-forms.ts";

const SELECT =
  "h-10 w-full rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none aria-invalid:border-danger";

/** The saved settings as the page may show them: never the key, only whether one is saved. */
export interface SavedAi {
  provider: Provider;
  model: string;
  baseUrl: string | null;
  hasKey: boolean;
  monthlyTokenLimit: number | null;
}

/** Sets up or changes the workspace's AI provider, in a dialog. */
export function AiSettingsButton({ slug, saved }: { slug: string; saved: SavedAi | null }) {
  const toast = useToast();
  return (
    <Modal
      title={saved ? "Change the AI provider" : "Set up the AI assistant"}
      description="Your own provider and key. Backcast sends it only aggregated metrics and names, never credentials or customer data."
      trigger={(open) => (
        <Button variant={saved ? "secondary" : "primary"} size="sm" onClick={open}>
          {saved ? "Change" : "Set up"}
        </Button>
      )}
    >
      {(close) => (
        <SettingsForm
          slug={slug}
          saved={saved}
          onSaved={() => {
            toast("Saved the AI settings.");
            close();
          }}
          onCancel={close}
        />
      )}
    </Modal>
  );
}

function SettingsForm({
  slug,
  saved,
  onSaved,
  onCancel,
}: {
  slug: string;
  saved: SavedAi | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [state, save, saving] = useActionState<SaveState, FormData>(saveAi, {});
  const [test, runTest, testing] = useActionState(testAi, {});
  const [provider, setProvider] = useState<Provider>(saved?.provider ?? "anthropic");
  // The form is sent from handlers rather than its `action`, so React doesn't reset it after
  // Test connection and lose what was typed before Save.
  const formRef = useRef<HTMLFormElement>(null);
  // Which ran last, so an older save's error doesn't outlive a newer test, or the other way.
  const [last, setLast] = useState<"save" | "test" | null>(null);
  const send = (which: "save" | "test", action: (form: FormData) => void) => {
    const form = formRef.current;
    if (!form || !form.reportValidity()) return;
    const data = new FormData(form);
    setLast(which);
    startTransition(() => action(data));
  };
  const [baseUrl, setBaseUrl] = useState(saved?.baseUrl ?? "");
  const [model, setModel] = useState(saved?.model ?? "");
  const [limit, setLimit] = useState(saved?.monthlyTokenLimit?.toString() ?? "");
  const prefix = useId();
  const id = (field: string) => `${prefix}-${field}`;
  const copy = PROVIDER_COPY[provider];
  // The error to show: the latest action's, when it was a form problem.
  const latest = last === "save" ? state : last === "test" ? test : null;
  const error = latest?.error ? latest : null;
  const errorField: AiField | undefined = error?.field;
  const fieldError = (field: AiField) => (errorField === field ? error?.error : undefined);
  const invalid = (field: AiField) =>
    errorField === field
      ? { "aria-invalid": true as const, "aria-describedby": `${id(field)}-error` }
      : { "aria-describedby": `${id(field)}-help` };
  useEffect(() => {
    if (state.saved) onSaved();
  }, [state]);
  // A saved key stays only while the provider and base URL do.
  const keepsKey =
    saved?.hasKey === true &&
    saved.provider === provider &&
    (saved.baseUrl ?? "") === baseUrl.trim().replace(/\/+$/, "");
  const busy = saving || testing;

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        send("save", save);
      }}
      className="flex flex-col gap-4"
      aria-label="AI provider settings"
    >
      {error && !error.field ? (
        <Alert tone="danger" role="alert">
          {error.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <Field id={id("provider")} label="Provider" error={fieldError("provider")}>
        <select
          id={id("provider")}
          name="provider"
          className={SELECT}
          value={provider}
          onChange={(e) => setProvider(e.target.value as Provider)}
          {...invalid("provider")}
        >
          {PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {PROVIDER_COPY[p].label}
            </option>
          ))}
        </select>
      </Field>
      {copy.needsBaseUrl ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Local servers">
          <span className="text-xs text-muted">Fill in for:</span>
          {LOCAL_PRESETS.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setBaseUrl(preset.baseUrl)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      ) : null}
      <Field
        id={id("model")}
        label="Model"
        help={`The provider's model id, such as ${copy.modelExample}. Pick one that can call tools.`}
        error={fieldError("model")}
      >
        <Input
          id={id("model")}
          name="model"
          required
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder={copy.modelExample}
          {...invalid("model")}
        />
      </Field>
      <Field
        id={id("baseUrl")}
        label={copy.needsBaseUrl ? "Base URL" : "Base URL (optional)"}
        help={
          copy.needsBaseUrl
            ? "The endpoint's OpenAI-compatible address, ending in /v1."
            : "Only to go through a gateway or proxy. Leave blank for the provider's own."
        }
        error={fieldError("baseUrl")}
      >
        <Input
          id={id("baseUrl")}
          name="baseUrl"
          type="url"
          inputMode="url"
          required={copy.needsBaseUrl}
          maxLength={500}
          autoComplete="off"
          spellCheck={false}
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          {...invalid("baseUrl")}
        />
      </Field>
      <Field
        id={id("key")}
        label={copy.needsKey ? "API key" : "API key (optional)"}
        help={
          keepsKey
            ? "A key is saved. Leave this blank to keep it."
            : saved?.hasKey
              ? `The saved key stays only with the same provider and base URL: enter the key for these. ${copy.keyHelp}`
              : copy.keyHelp
        }
        error={fieldError("key")}
      >
        <Input
          id={id("key")}
          name="key"
          type="password"
          required={copy.needsKey && !keepsKey}
          maxLength={2000}
          autoComplete="off"
          spellCheck={false}
          {...invalid("key")}
        />
      </Field>
      <Field
        id={id("monthlyTokenLimit")}
        label="Monthly token limit (optional)"
        help="Stops the assistant for the rest of the month (UTC) once the workspace has used this many tokens. Blank for no limit."
        error={fieldError("monthlyTokenLimit")}
      >
        <Input
          id={id("monthlyTokenLimit")}
          name="monthlyTokenLimit"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          {...invalid("monthlyTokenLimit")}
        />
      </Field>
      <div role="status" aria-live="polite" className="min-h-0">
        {test.result ? (
          test.result.ok ? (
            <p className="flex items-start gap-1.5 text-sm text-success">
              <Icon name="check" size={16} strokeWidth={2} className="mt-0.5 shrink-0" />
              <span>{test.result.message}</span>
            </p>
          ) : (
            <Alert tone="warning">{test.result.message}</Alert>
          )
        ) : null}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="button"
          variant="secondary"
          onClick={() => send("test", runTest)}
          disabled={busy}
        >
          {testing ? "Testing…" : "Test connection"}
        </Button>
        <ModalButtons onCancel={onCancel} busy={saving}>
          <Button type="submit" disabled={busy}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </ModalButtons>
      </div>
    </form>
  );
}

/** Turns the assistant off, after a confirmation that says what that means. */
export function RemoveAiButton({ slug }: { slug: string }) {
  const descId = useId();
  const toast = useToast();
  // A refusal stays in the dialog, as an alert: the toast is for what was done.
  const [error, setError] = useState<string | null>(null);
  const remove = (close: () => void) => async (form: FormData) => {
    const outcome = await removeAi(form);
    if (outcome.error) {
      setError(outcome.error);
      return;
    }
    setError(null);
    close();
    toast("Removed the AI settings.");
    setTimeout(() => document.getElementById("ai-heading")?.focus(), 50);
  };
  return (
    <Modal
      title="Remove the AI settings?"
      onClosed={() => setError(null)}
      trigger={(open) => (
        <Button variant="ghost" size="sm" onClick={open} className="text-danger hover:bg-danger-bg">
          Remove
        </Button>
      )}
    >
      {(close) => (
        <form action={remove(close)} className="flex flex-col gap-4">
          <input type="hidden" name="slug" value={slug} />
          <p id={descId} className="text-sm text-text-2">
            The assistant stops answering in this workspace, and the saved key is deleted.
            People&apos;s saved conversations stay.
          </p>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <ModalButtons onCancel={close}>
            <Button type="submit" variant="danger" aria-describedby={descId}>
              Remove settings
            </Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}
