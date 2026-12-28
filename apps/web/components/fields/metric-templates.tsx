"use client";

import {
  Alert,
  Button,
  Field,
  focusProblemNext,
  Input,
  Modal,
  ModalButtons,
  useToast,
} from "@backcast/ui";
import { useId, useState, useTransition } from "react";
import type { MetricActionResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/metric-actions.ts";
import type { TemplateView } from "../../lib/metric-builder-data.ts";

type Save = (
  templateId: string,
  pick: { label: string; key: string; platforms: string[] },
) => Promise<MetricActionResult>;

const GROUPS = [
  { group: "paid", title: "Paid" },
  { group: "store", title: "Store" },
  { group: "email", title: "Email" },
  { group: "sms", title: "SMS" },
] as const;

const KEY = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * The metric templates (ADR 0045, amended at build): a list a person opens and picks from. Picking
 * one shows its formula, its name and key, and the brand's ad platforms it adds up, all ticked; it's
 * saved only when the person saves it, as the team's own custom metric, theirs to rename, edit or
 * archive. One the brand lacks a source for is shown grayed, saying what to connect.
 */
export function MetricTemplates({
  templates,
  save,
}: {
  templates: readonly TemplateView[];
  save: Save;
}) {
  const [picked, setPicked] = useState<TemplateView | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title={picked ? picked.label : "Metric templates"}
      description={
        picked
          ? picked.description
          : "Common metrics, one for each source they can be worked out from. Pick one to save it as your own custom metric: you can rename, edit or archive it afterwards."
      }
      locked={busy}
      onClosed={() => setPicked(null)}
      className="w-[min(680px,calc(100vw-32px))]"
      trigger={(open) => (
        <Button variant="secondary" onClick={open} aria-haspopup="dialog">
          Metric templates
        </Button>
      )}
    >
      {(close) =>
        picked ? (
          <TemplateForm
            template={picked}
            save={save}
            back={() => setPicked(null)}
            close={close}
            onBusy={setBusy}
          />
        ) : (
          <TemplateList templates={templates} pick={setPicked} close={close} />
        )
      }
    </Modal>
  );
}

function TemplateList({
  templates,
  pick,
  close,
}: {
  templates: readonly TemplateView[];
  pick: (t: TemplateView) => void;
  close: () => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-5">
      {GROUPS.map(({ group, title }) => {
        const listed = templates.filter((t) => t.group === group);
        if (listed.length === 0) return null;
        return (
          <section key={group} aria-labelledby={`${id}-${group}`} className="flex flex-col gap-2">
            <h3 id={`${id}-${group}`} className="text-[13px] font-semibold text-text-2">
              {title}
            </h3>
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
              {listed.map((t) => (
                <li
                  key={t.id}
                  className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className={t.needs ? "flex flex-col text-muted" : "flex flex-col"}>
                    <span className="text-sm font-medium">{t.label}</span>
                    <span className="text-xs text-muted">{t.description}</span>
                  </div>
                  {t.needs ? (
                    <span className="text-xs text-muted sm:max-w-[45%] sm:text-right">
                      {t.needs}
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="self-start sm:self-auto"
                      aria-label={`Use ${t.label}`}
                      onClick={() => pick(t)}
                    >
                      Use
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <div className="flex justify-end">
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
      </div>
    </div>
  );
}

function TemplateForm({
  template,
  save,
  back,
  close,
  onBusy,
}: {
  template: TemplateView;
  save: Save;
  back: () => void;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const toast = useToast();
  const [label, setLabel] = useState(template.label);
  const [key, setKey] = useState(template.key);
  const [ticked, setTicked] = useState<string[]>(() => template.platforms.map((p) => p.key));
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const problems = new Map<string, string>();
  if (label.trim() === "") problems.set("label", "Give it a name.");
  if (!KEY.test(key)) {
    problems.set("key", "Lowercase letters, numbers and underscores, starting with a letter.");
  }
  if (ticked.length < template.minPlatforms) {
    problems.set(
      "platforms",
      template.minPlatforms > 1
        ? "Tick at least two ad platforms."
        : "Tick at least one ad platform.",
    );
  }
  const shown = touched ? problems : new Map<string, string>();

  const submit = () => {
    setTouched(true);
    setError(null);
    if (problems.size > 0) return;
    onBusy(true);
    startTransition(async () => {
      let result: MetricActionResult;
      try {
        result = await save(template.id, { label: label.trim(), key, platforms: ticked });
      } catch {
        result = { error: "It wasn't saved. Try again." };
      } finally {
        onBusy(false);
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      toast(`${label.trim()} added.`);
      close();
    });
  };

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
        focusProblemNext(e.currentTarget);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-label`} label="Name" error={shown.get("label")}>
          <Input
            id={`${id}-label`}
            value={label}
            aria-invalid={shown.has("label") || undefined}
            aria-describedby={shown.has("label") ? `${id}-label-error` : undefined}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        <Field
          id={`${id}-key`}
          label="Key"
          help="Lowercase letters, numbers and underscores."
          error={shown.get("key")}
        >
          <Input
            id={`${id}-key`}
            className="font-mono"
            value={key}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={shown.has("key") || undefined}
            aria-describedby={shown.has("key") ? `${id}-key-error` : `${id}-key-help`}
            onChange={(e) => setKey(e.target.value)}
          />
        </Field>
      </div>
      {template.platforms.length > 0 ? (
        <fieldset
          className="flex flex-col gap-1"
          aria-describedby={shown.has("platforms") ? `${id}-platforms-error` : undefined}
        >
          <legend className="mb-1 text-[13px] font-medium">Add up these ad platforms</legend>
          {template.platforms.map((p) => (
            <label key={p.key} className="flex min-h-11 items-center gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={ticked.includes(p.key)}
                onChange={(e) =>
                  setTicked((t) =>
                    e.target.checked ? [...t, p.key] : t.filter((k) => k !== p.key),
                  )
                }
                className="size-5 shrink-0 accent-(--action)"
              />
              {p.name}
            </label>
          ))}
          {shown.has("platforms") ? (
            <p id={`${id}-platforms-error`} className="text-xs text-danger">
              {shown.get("platforms")}
            </p>
          ) : null}
        </fieldset>
      ) : null}
      <p className="text-xs text-muted">
        Saved as your own custom metric. Each side is added up over the period before it&apos;s
        divided.
      </p>
      {error || (touched && problems.size > 0) ? (
        <Alert tone="danger" role="alert">
          {error ?? "Fix the marked problems first."}
        </Alert>
      ) : null}
      <ModalButtons onCancel={back} cancelLabel="Back" busy={pending}>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : "Save metric"}
        </Button>
      </ModalButtons>
    </form>
  );
}
