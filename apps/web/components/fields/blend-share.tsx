"use client";

import { Button, useToast } from "@backcast/ui";
import { useState, useTransition } from "react";
import type { BlendActionResult } from "../../app/(app)/w/[slug]/b/[brandId]/fields/blend-actions.ts";

/**
 * Saves a copy of a brand's blend as a workspace template, which any brand can then add from
 * **From a template**. The brand's own blend doesn't change. A refusal (a part tied to this brand's
 * sheet, a template of that key already) shows beside the button.
 */
export function BlendShare({
  label,
  share,
}: {
  label: string;
  share: () => Promise<BlendActionResult>;
}) {
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => {
          setError(null);
          startTransition(async () => {
            const result = await share();
            if (result.error) setError(result.error);
            else toast(`${label} is now a template every brand can add.`);
          });
        }}
      >
        Save as template
      </Button>
      {error ? (
        <p role="alert" className="basis-full text-sm text-danger">
          {error}
        </p>
      ) : null}
    </>
  );
}
