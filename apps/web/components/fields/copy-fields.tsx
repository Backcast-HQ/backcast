"use client";

import { Alert, Button, Modal, ModalButtons, useToast } from "@backcast/ui";
import { useId, useState, useTransition } from "react";
import type { CopyFieldsResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/actions.ts";
import { copiedText } from "../../lib/fields.ts";
import { selectClass } from "./rule-editor.tsx";

type Copy = (fromBrandId: string, replace: boolean) => Promise<CopyFieldsResult>;

/**
 * Copies another brand's own fields to this one, in a dialog: pick the brand, and whether fields
 * this brand already has with the same key are replaced or kept. What it did shows as a toast.
 */
export function CopyFields({
  brands,
  copy,
}: {
  brands: readonly { id: string; name: string }[];
  copy: Copy;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      title="Copy fields from a brand"
      description="Copies that brand's own fields, not the workspace's it inherits. Fields that read others need those copied too, or kept here already."
      locked={busy}
      trigger={(open) => (
        <Button variant="secondary" onClick={open} aria-haspopup="dialog">
          Copy from a brand
        </Button>
      )}
    >
      {(close) => <CopyForm brands={brands} copy={copy} close={close} onBusy={setBusy} />}
    </Modal>
  );
}

/** The dialog's form, mounted each time it opens, so it starts fresh. */
function CopyForm({
  brands,
  copy,
  close,
  onBusy,
}: {
  brands: readonly { id: string; name: string }[];
  copy: Copy;
  close: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const id = useId();
  const toast = useToast();
  const [from, setFrom] = useState(brands[0]?.id ?? "");
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(null);
    onBusy(true);
    startTransition(async () => {
      let result: CopyFieldsResult;
      try {
        result = await copy(from, replace);
      } catch {
        result = { error: "The copy didn't go through. Try again." };
      } finally {
        // Never leave the dialog locked, whatever the answer.
        onBusy(false);
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      toast(copiedText({ copied: result.copied ?? 0, skipped: result.skipped ?? 0 }));
      close();
    });
  };

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-from`} className="text-[13px] font-medium">
          Brand
        </label>
        <select
          id={`${id}-from`}
          className={selectClass}
          value={from}
          onChange={(e) => setFrom(e.target.value)}
        >
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
      <label className="flex min-h-10 items-center gap-2.5 text-sm">
        <input
          type="checkbox"
          checked={replace}
          onChange={(e) => setReplace(e.target.checked)}
          className="size-5 shrink-0 accent-(--action)"
        />
        Replace fields this brand already has with the same key
      </label>
      {error ? (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      ) : null}
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" disabled={pending || from === ""}>
          {pending ? "Copying…" : "Copy fields"}
        </Button>
      </ModalButtons>
    </form>
  );
}
