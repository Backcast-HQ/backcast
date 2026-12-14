"use client";

import { Alert, Button, Modal, ModalButtons, useToast } from "@backcast/ui";
import { useState, useTransition } from "react";
import type { BlendActionResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/blend-actions.ts";
import { formulaText, type BlendView } from "../../lib/blends.ts";

/**
 * The workspace's blend templates (ADR 0042), in a dialog: each one's name and parts, with a button
 * that copies it into this brand. The copy is the brand's own from then on. A template whose key
 * the brand already has says so instead.
 */
export function BlendTemplates({
  templates,
  taken,
  copy,
}: {
  templates: readonly BlendView[];
  /** The keys the brand's blends already have, archived ones included. */
  taken: readonly string[];
  copy: (templateId: string) => Promise<BlendActionResult>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title="Add a blend from a template"
      description="Templates are the workspace's blends, saved from a brand. A copy here is this brand's own."
      locked={busy}
      trigger={(open) => (
        <Button variant="secondary" onClick={open} aria-haspopup="dialog">
          From a template
        </Button>
      )}
    >
      {(close) => (
        <TemplateList
          templates={templates}
          taken={taken}
          copy={copy}
          close={close}
          onBusy={setBusy}
        />
      )}
    </Modal>
  );
}

function TemplateList({
  templates,
  taken,
  copy,
  close,
  onBusy,
}: {
  templates: readonly BlendView[];
  taken: readonly string[];
  copy: (templateId: string) => Promise<BlendActionResult>;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const add = (template: BlendView) => {
    setError(null);
    onBusy(true);
    startTransition(async () => {
      let result: BlendActionResult;
      try {
        result = await copy(template.id);
      } catch {
        result = { error: "The template wasn't added. Try again." };
      } finally {
        onBusy(false);
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      toast(`${template.label} added.`);
      close();
    });
  };
  return (
    <div className="flex flex-col gap-4">
      <ul className="flex flex-col gap-3">
        {templates.map((t) => {
          const labels = new Map(t.parts.map((p) => [p.key, p.label]));
          const has = taken.includes(t.key);
          return (
            <li
              key={t.id}
              className="flex flex-col gap-2 rounded-md border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium">{t.label}</span>
                <span className="text-xs text-text-2">{formulaText(t.definition, labels)}</span>
              </div>
              {has ? (
                <span className="text-xs text-muted">This brand has blend.{t.key}</span>
              ) : (
                <Button size="sm" disabled={pending} onClick={() => add(t)}>
                  Add<span className="sr-only"> {t.label}</span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <ModalButtons onCancel={close} cancelLabel="Close" busy={pending}>
        {null}
      </ModalButtons>
    </div>
  );
}
