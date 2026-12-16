"use client";

import { FIELD_TEMPLATES } from "@backcast/core/field-templates";
import { Button, Modal } from "@backcast/ui";
import type {
  FieldActionResult,
  FieldDraft,
} from "../../app/(app)/w/[slug]/b/[brandId]/fields/actions.ts";
import { FieldEditor, type EditorContext } from "./field-editor.tsx";

/**
 * Custom dimension templates (ADR 0045, amended at build): a list a person opens and picks from.
 * **Use** opens the field editor with the template's rules filled in, to change before saving;
 * nothing is saved until they save it, as the brand's own field. Its key is the template's,
 * numbered past one the brand has.
 */
export function FieldTemplates({
  context,
  save,
}: {
  context: EditorContext;
  save: (draft: FieldDraft) => Promise<FieldActionResult>;
}) {
  const taken = new Set(context.fields.map((f) => f.key));
  const free = (key: string) => {
    let k = key;
    for (let n = 2; taken.has(k); n++) k = `${key}_${n}`;
    return k;
  };
  return (
    <Modal
      title="Field templates"
      description="Starting rules for fields teams often make. Use one to open it in the editor, change its rules to fit your campaign names, then save it as your own field."
      className="w-[min(680px,calc(100vw-32px))]"
      trigger={(open) => (
        <Button variant="secondary" onClick={open} aria-haspopup="dialog">
          Field templates
        </Button>
      )}
    >
      {(close) => (
        <div className="flex flex-col gap-5">
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {FIELD_TEMPLATES.map((t) => (
              <li
                key={t.key}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col">
                  <span className="text-sm font-medium">{t.label}</span>
                  <span className="text-xs text-muted">{t.description}</span>
                </div>
                <div className="self-start sm:self-auto">
                  <FieldEditor
                    field={null}
                    start={{
                      label: t.label,
                      key: free(t.key),
                      rules: t.rules,
                      fallback: t.fallback,
                    }}
                    context={context}
                    save={save}
                    trigger={{
                      label: "Use",
                      variant: "secondary",
                      size: "sm",
                      name: `Use ${t.label}`,
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
