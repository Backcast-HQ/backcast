"use client";

import type { ReportDefinition } from "@backcast/reporting";
import { Alert, Badge, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import { useState, useEffect } from "react";
import {
  deleteTemplateAction,
  saveTemplateAction,
  updateTemplateAction,
  type TemplateState,
} from "../../app/(app)/w/[slug]/b/[brandId]/reports/actions.ts";
import { templateDefinition } from "../../lib/report-templates.ts";
import { useFormAction } from "../../lib/use-action.ts";

const PURPOSE_MAX = 500;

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
          className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--focus-halo)] focus-visible:outline-none"
        />
      </Field>
    </>
  );
}

function Refusal({ id, state }: { id: string; state: TemplateState }) {
  if (!state.error) return null;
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
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="Save as a template"
      description="Anyone in this workspace can start a report or a tab from it. Reports made from it get their own copy."
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button variant="secondary" onClick={open} disabled={disabled}>
          Save as a template
        </Button>
      )}
    >
      {(close) => (
        <SaveForm
          fields={{ slug, brandId }}
          definition={definition}
          tabId={tabId}
          tabName={tabName}
          close={close}
          onSending={setSending}
        />
      )}
    </Modal>
  );
}

/** A template dialog's form: what to send it with, and what to tell its dialog. */
interface FormProps {
  fields: Record<string, string>;
  close: () => void;
  onSending: (sending: boolean) => void;
}

function Hidden({ fields }: { fields: Record<string, string> }) {
  return Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

function SaveForm({
  fields,
  definition,
  tabId,
  tabName,
  close,
  onSending,
}: FormProps & { definition: ReportDefinition; tabId: string; tabName: string }) {
  const { state, pending, form } = useFormAction<TemplateState>(
    async (_prev, sent) => {
      const kind = sent.get("kind") === "report" ? "report" : "tab";
      const saved = templateDefinition(definition, kind, tabId);
      if (!saved) return { error: "That page is gone. Pick another and try again." };
      sent.set("definition", JSON.stringify(saved));
      return saveTemplateAction(sent);
    },
    { onDone: close },
  );
  useEffect(() => onSending(pending), [pending]);
  return (
    <form {...form} className="flex flex-col gap-4">
      <Refusal id="save-template-error" state={state} />
      <Hidden fields={fields} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-[13px] font-medium">Save</legend>
        <label className="flex items-center gap-2.5 text-sm">
          <input
            type="radio"
            name="kind"
            value="tab"
            defaultChecked
            className="size-4 accent-action"
          />
          This page, {tabName}
        </label>
        <label className="flex items-center gap-2.5 text-sm">
          <input type="radio" name="kind" value="report" className="size-4 accent-action" />
          The whole report
        </label>
      </fieldset>
      <TemplateFields
        idPrefix="save-template"
        name={tabName}
        purpose=""
        invalid={state.error !== undefined}
      />
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : "Save template"}
        </Button>
      </ModalButtons>
    </form>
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
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="Edit template"
      description="Its name and what it's for. Reports already made from it don't change."
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open} aria-label={`Edit ${template.name}`}>
          Edit
        </Button>
      )}
    >
      {(close) => (
        <EditForm
          fields={{ slug, brandId, templateId: template.id }}
          template={template}
          close={close}
          onSending={setSending}
        />
      )}
    </Modal>
  );
}

function EditForm({ fields, template, close, onSending }: FormProps & { template: TemplateRow }) {
  const { state, pending, form } = useFormAction<TemplateState>(
    (_prev, sent) => updateTemplateAction(sent),
    { onDone: close, repeatable: true },
  );
  useEffect(() => onSending(pending), [pending]);
  const id = `edit-template-${template.id}`;
  return (
    <form {...form} className="flex flex-col gap-4">
      <Refusal id={`${id}-error`} state={state} />
      <Hidden fields={fields} />
      <TemplateFields
        idPrefix={id}
        name={template.name}
        purpose={template.purpose}
        invalid={state.error !== undefined}
      />
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" pending={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </ModalButtons>
    </form>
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
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="Delete this template?"
      description={`“${template.name}” goes for everyone in the workspace. Reports already made from it keep their copies.`}
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button size="sm" variant="secondary" onClick={open} aria-label={`Delete ${template.name}`}>
          Delete…
        </Button>
      )}
    >
      {(close) => (
        <DeleteForm
          fields={{ slug, brandId, templateId: template.id }}
          close={close}
          onSending={setSending}
        />
      )}
    </Modal>
  );
}

function DeleteForm({ fields, close, onSending }: FormProps) {
  const { state, pending, form } = useFormAction<TemplateState>(
    (_prev, sent) => deleteTemplateAction(sent),
    { onDone: close, repeatable: true },
  );
  useEffect(() => onSending(pending), [pending]);
  return (
    <form {...form} className="flex flex-col gap-4">
      <Refusal id={`delete-template-${fields.templateId}-error`} state={state} />
      <Hidden fields={fields} />
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" variant="danger" pending={pending}>
          {pending ? "Deleting…" : "Delete template"}
        </Button>
      </ModalButtons>
    </form>
  );
}
