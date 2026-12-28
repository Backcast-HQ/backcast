"use client";

import { parseHex } from "@backcast/branding";
import { Alert, Button, Input } from "@backcast/ui";
import { useState } from "react";
import type { BrandLogoState } from "../app/(app)/w/[slug]/b/[brandId]/settings/actions.ts";
import { BrandLogoImage } from "./brand-logo.tsx";
import { useFormAction } from "../lib/use-action.ts";
import type { ActionResult } from "../lib/action-result.ts";

type Action = (prev: BrandLogoState, form: FormData) => Promise<BrandLogoState>;

/**
 * A brand's logo and the color behind it, for owners and admins (ADR 0029). PNG, JPEG or WebP, up
 * to 512 KB; the server checks the file by its bytes.
 */
export function BrandLogoForm({
  save,
  remove,
  logo,
  background,
}: {
  save: Action;
  remove: (prev: ActionResult, form: FormData) => Promise<ActionResult>;
  /** The current logo's URL, or null. */
  logo: string | null;
  background: string | null;
}) {
  const { state, pending, form } = useFormAction(save);
  // Here rather than with its button, which goes with the logo: removed before the page's scripts
  // loaded, its answer comes back with a page that has no button to tell it.
  const removal = useFormAction<ActionResult>(remove, { errors: "toast", repeatable: true });
  const [back, setBack] = useState(background ?? "");
  const backHex = back.trim() === "" ? "#ffffff" : parseHex(back);
  // Over the limit is refused here, before the upload: a body over 1 MB never reaches the action.
  const [tooBig, setTooBig] = useState(false);
  const error = tooBig ? "The logo is over 512 KB. Export a smaller PNG." : state.error;
  const fileError = tooBig || state.field === "file";

  return (
    <div className="flex flex-col gap-4">
      {error ? (
        <Alert tone="danger" role="alert" id="logo-error">
          {error}
        </Alert>
      ) : null}
      {logo ? (
        <BrandLogoImage src={logo} background={backHex} height={56} alt="The brand's logo" />
      ) : (
        <p className="text-sm text-muted">No logo yet: the brand shows its initials.</p>
      )}
      <form {...form} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="logo-file" className="text-[13px] font-medium">
            {logo ? "Replace the logo" : "Logo file"}
          </label>
          <input
            id="logo-file"
            name="file"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => setTooBig((e.target.files?.[0]?.size ?? 0) > 512 * 1024)}
            aria-describedby={fileError ? "logo-file-help logo-error" : "logo-file-help"}
            aria-invalid={fileError || undefined}
            className="text-sm file:mr-3 file:h-10 file:rounded-md file:border file:border-border-strong file:bg-surface file:px-3 file:text-sm file:text-text"
          />
          <span id="logo-file-help" className="text-xs text-muted">
            PNG, JPEG or WebP, up to 512 KB, 32 to 4096 pixels a side. SVG isn&apos;t accepted:
            export the logo as a PNG.
          </span>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="logo-background" className="text-[13px] font-medium">
            Background
          </label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Pick a background color"
              value={backHex ?? "#ffffff"}
              onChange={(e) => setBack(e.target.value)}
              className="h-10 w-12 shrink-0 cursor-pointer rounded-md border border-border-strong bg-surface p-1"
            />
            <Input
              id="logo-background"
              name="background"
              value={back}
              onChange={(e) => setBack(e.target.value)}
              placeholder="#ffffff"
              spellCheck={false}
              autoComplete="off"
              maxLength={7}
              className="tabular max-w-36"
              aria-invalid={state.field === "background" || undefined}
              aria-describedby={
                state.field === "background"
                  ? "logo-background-help logo-error"
                  : "logo-background-help"
              }
            />
          </div>
          <span id="logo-background-help" className="text-xs text-muted">
            Behind the logo in light and dark mode. Empty is white; pick a dark one for a logo drawn
            in white.
          </span>
        </div>
        <Button
          type="submit"
          disabled={!backHex || tooBig}
          pending={pending}
          className="w-full sm:w-auto sm:self-start"
        >
          {pending ? "Saving…" : "Save logo"}
        </Button>
      </form>
      {logo ? (
        <form {...removal.form}>
          <Button
            type="submit"
            variant="secondary"
            pending={removal.pending}
            className="w-full sm:w-auto"
          >
            {removal.pending ? "Removing…" : "Remove logo"}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
