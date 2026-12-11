"use client";

import type { ReportDefinition } from "@backcast/reporting";
import { Alert, Badge, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useState } from "react";
import {
  deleteTemplateAction,
  saveTemplateAction,
  updateTemplateAction,
  type TemplateState,
} from "../../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts";
import { templateDefinition } from "../../lib/report-templates.ts";

const PURPOSE_MAX = 500;

/**
 * What the form held when it was sent. React resets a form after its action runs, back to the
 * fields' default values, so these become the defaults: a refusal keeps what was typed.
 */
interface Entered {
  name: string;
  purpose: string;
  kind: "report" | "tab";
}

function entered(form: FormData): Entered {
  const text = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" ? v : "";
  };
  return {
    name: text("name"),
    purpose: text("purpose"),
    kind: form.get("kind") === "report" ? "report" : "tab",
  };
}

/** The fields every template form has: its name and what it's for. */
function TemplateFields({
  idPrefix,
  name,
  purpose,
  invalid,
}: {
  idPrefix: string;
  name: string;
  purpose: string;
  invalid: boolean;
}) {
  const aria = invalid
    ? { "aria-invalid": true as const, "aria-describedby": `${idPrefix}-error` }
    : {};
  return (
    <>
      <Field id={`${idPrefix}-name`} label="Name">
        <Input
          id={`${idPrefix}-name`}
          name="name"
          required
          maxLength={120}
          autoComplete="off"
          defaultValue={name}
          {...aria}
        />
      </Field>
      <Field id={`${idPrefix}-purpose`} label="What it's for">
        <textarea
          id={`${idPrefix}-purpose`}
          name="purpose"
          rows={3}
          maxLength={PURPOSE_MAX}
          defaultValue={purpose}
          className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none"
        />
      </Field>
    </>
  );
}

function Refusal({ id, state }: { id: string; state: TemplateState | null }) {
  if (!state || state.done) return null;
  return (
    <Alert tone="danger" role="alert" id={id}>
      <p>{state.error}</p>
      {state.problems ? (
        <ul className="mt-1 list-disc pl-5">
          {state.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
    </Alert>
  );
}

/**
 * "Save as a template": this page or the whole report, with a name and what it's for, kept in the
 * workspace for anyone in it to start a report or a tab from (ADR 0019, "Saved templates").
 */
export function SaveTemplateButton({
  slug,
  brandId,
  definition,
  tabId,
  tabName,
  disabled,
}: {
  slug: string;
  brandId: string;
  definition: ReportDefinition;
  tabId: string;
  tabName: string;
  disabled: boolean;
}) {
  const [state, setState] = useState<TemplateState | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState<Entered | null>(null);
  return (
    <Modal
      title={state?.done ? "Template saved" : "Save as a template"}
      description={
        state?.done
          ? `“${state.name}” is in Your templates: a page under Add tab and New report, a whole report under New report.`
          : "Anyone in this workspace can start a report or a tab from it. Reports made from it get their own copy."
      }
      locked={pending}
      onClosed={() => {
        setState(null);
        setSent(null);
      }}
      trigger={(open) => (
        <Button variant="secondary" onClick={open} disabled={disabled}>
          Save as a template
        </Button>
      )}
    >
      {(close) =>
        state?.done ? (
          <ModalButtons>
            <Button onClick={close}>Done</Button>
          </ModalButtons>
        ) : (
          <form
            className="flex flex-col gap-4"
            action={async (form) => {
              const now = entered(form);
              setSent(now);
              const saved = templateDefinition(definition, now.kind, tabId);
              if (!saved) {
                setState({ error: "That page is gone. Pick another and try again." });
                return;
              }
              form.set("definition", JSON.stringify(saved));
              setPending(true);
              try {
                setState(await saveTemplateAction(form));
              } catch {
                setState({ error: "The template couldn't be saved. Try again." });
              } finally {
                setPending(false);
              }
            }}
          >
            <Refusal id="save-template-error" state={state} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="brandId" value={brandId} />
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-[13px] font-medium">Save</legend>
              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="radio"
                  name="kind"
                  value="tab"
                  defaultChecked={sent?.kind !== "report"}
                  className="size-4 accent-action"
                />
                This page, {tabName}
              </label>
              <label className="flex items-center gap-2.5 text-sm">
                <input
                  type="radio"
                  name="kind"
                  value="report"
                  defaultChecked={sent?.kind === "report"}
                  className="size-4 accent-action"
                />
                The whole report
              </label>
            </fieldset>
            <TemplateFields
              idPrefix="save-template"
              name={sent?.name ?? tabName}
              purpose={sent?.purpose ?? ""}
              invalid={Boolean(state && !state.done)}
            />
            <ModalButtons onCancel={close} busy={pending}>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Save template"}
              </Button>
            </ModalButtons>
          </form>
        )
      }
    </Modal>
  );
}

export interface TemplateRow {
  id: string;
  kind: "report" | "tab";
  name: string;
  purpose: string;
  detail: string;
}

/**
 * The workspace's saved templates on the reports page: what each is for, and for owners and
 * admins, Edit (its name and what it's for) and Delete.
 */
export function TemplateList({
  slug,
  brandId,
  templates,
  canManage,
}: {
  slug: string;
  brandId: string;
  templates: readonly TemplateRow[];
  canManage: boolean;
}) {
  return (
    <ul
      aria-label="Your templates"
      className="divide-y divide-sunken overflow-hidden rounded-lg border border-border bg-surface"
    >
      {templates.map((t) => (
        <li key={t.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
              {t.name}
              <Badge tone="neutral">{t.kind === "tab" ? "Page" : "Report"}</Badge>
            </p>
            {t.purpose ? <p className="text-sm text-text-2">{t.purpose}</p> : null}
            <p className="text-xs text-muted">{t.detail}</p>
          </div>
          {canManage ? (
            <div className="flex gap-2">
              <EditTemplateButton slug={slug} brandId={brandId} template={t} />
              <DeleteTemplateButton slug={slug} brandId={brandId} template={t} />
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function EditTemplateButton({
  slug,
  brandId,
  template,
}: {
  slug: string;
  brandId: string;
  template: TemplateRow;
}) {
  const [state, setState] = useState<TemplateState | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState<Entered | null>(null);
  return (
    <Modal
      title="Edit template"
      description="Its name and what it's for. Reports already made from it don't change."
      locked={pending}
      onClosed={() => {
        setState(null);
        setSent(null);
      }}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open} aria-label={`Edit ${template.name}`}>
          Edit
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          action={async (form) => {
            setSent(entered(form));
            setPending(true);
            try {
              const answer = await updateTemplateAction(form);
              setState(answer);
              if (answer.done) close();
            } catch {
              setState({ error: "The template couldn't be changed. Try again." });
            } finally {
              setPending(false);
            }
          }}
        >
          <Refusal id={`edit-template-${template.id}-error`} state={state} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="templateId" value={template.id} />
          <TemplateFields
            idPrefix={`edit-template-${template.id}`}
            name={sent?.name ?? template.name}
            purpose={sent?.purpose ?? template.purpose}
            invalid={Boolean(state && !state.done)}
          />
          <ModalButtons onCancel={close} busy={pending}>
            <Button type="submit" disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}

function DeleteTemplateButton({
  slug,
  brandId,
  template,
}: {
  slug: string;
  brandId: string;
  template: TemplateRow;
}) {
  const [state, setState] = useState<TemplateState | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Modal
      title="Delete this template?"
      description={`“${template.name}” goes for everyone in the workspace. Reports already made from it keep their copies.`}
      locked={pending}
      onClosed={() => setState(null)}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open} aria-label={`Delete ${template.name}`}>
          Delete…
        </Button>
      )}
    >
      {(close) => (
        <form
          className="flex flex-col gap-4"
          action={async (form) => {
            setPending(true);
            try {
              const answer = await deleteTemplateAction(form);
              setState(answer);
              if (answer.done) close();
            } catch {
              setState({ error: "The template couldn't be deleted. Try again." });
            } finally {
              setPending(false);
            }
          }}
        >
          <Refusal id={`delete-template-${template.id}-error`} state={state} />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="brandId" value={brandId} />
          <input type="hidden" name="templateId" value={template.id} />
          <ModalButtons onCancel={close} busy={pending}>
            <Button type="submit" variant="danger" disabled={pending}>
              {pending ? "Deleting…" : "Delete template"}
            </Button>
          </ModalButtons>
        </form>
      )}
    </Modal>
  );
}
