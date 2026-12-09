"use client";

import { Alert, Button, Icon } from "@backcast/ui";
import { useId, useRef, useState, useTransition } from "react";
import type { CopyFieldsResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/actions.ts";
import { copiedText } from "../../lib/fields.ts";
import { selectClass } from "./rule-editor.tsx";

/**
 * Copies another brand's own fields to this one, in a small dialog: pick the brand, and whether
 * fields this brand already has with the same key are replaced or kept.
 */
export function CopyFields({
  brands,
  copy,
}: {
  brands: readonly { id: string; name: string }[];
  copy: (fromBrandId: string, replace: boolean) => Promise<CopyFieldsResult>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [from, setFrom] = useState(brands[0]?.id ?? "");
  const [replace, setReplace] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const open = () => {
    setFrom(brands[0]?.id ?? "");
    setReplace(false);
    setError(null);
    setDone(null);
    dialog.current?.showModal();
  };
  const submit = () => {
    setError(null);
    startTransition(async () => {
      const result = await copy(from, replace);
      if (result.error) setError(result.error);
      else setDone(copiedText({ copied: result.copied ?? 0, skipped: result.skipped ?? 0 }));
    });
  };

  return (
    <>
      <Button variant="secondary" onClick={open} aria-haspopup="dialog">
        Copy from a brand
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        className="m-auto w-[min(480px,94vw)] rounded-xl border border-border bg-surface p-0 text-left text-text backdrop:bg-black/40"
      >
        <form
          className="flex flex-col gap-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="flex items-start justify-between gap-3">
            <h2 id={`${id}-title`} className="font-display text-lg font-semibold">
              Copy fields from a brand
            </h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => dialog.current?.close()}
              className="-mt-2 -mr-2 flex size-11 items-center justify-center rounded-md hover:bg-ghost-hover"
            >
              <Icon name="close" size={20} />
            </button>
          </div>
          <p className="text-sm text-text-2">
            Copies that brand&apos;s own fields, not the workspace&apos;s it inherits. Fields that
            read others need those copied too, or kept here already.
          </p>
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
          ) : done ? (
            <p role="status" className="text-sm text-text-2">
              {done}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" onClick={() => dialog.current?.close()}>
              {done ? "Done" : "Cancel"}
            </Button>
            <Button type="submit" disabled={pending || from === ""}>
              {pending ? "Copying…" : "Copy fields"}
            </Button>
          </div>
        </form>
      </dialog>
    </>
  );
}
