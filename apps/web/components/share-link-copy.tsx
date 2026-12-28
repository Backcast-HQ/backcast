"use client";

import { Button } from "@backcast/ui";
import { useState } from "react";
import { copyShareLinkAction } from "../app/(app)/w/[slug]/b/[brandId]/sharing/actions.ts";
import { useAct } from "../lib/use-action.ts";
import { useCopy } from "../lib/use-copy.ts";

/**
 * Copies a live link's address again. The address is fetched from its sealed copy only when asked,
 * never sent with the page. If the clipboard refuses, the address shows to select by hand.
 */
export function CopyShareLink({
  slug,
  brandId,
  linkId,
  label,
}: {
  slug: string;
  brandId: string;
  linkId: string;
  /** The link's name, for the button's accessible name. */
  label: string;
}) {
  const [act, pending] = useAct();
  const copy = useCopy("link");
  const [shown, setShown] = useState<string | null>(null);
  const copyLink = () => {
    const form = new FormData();
    form.set("slug", slug);
    form.set("brandId", brandId);
    form.set("linkId", linkId);
    const address = new Promise<string>((found, none) => {
      act(async () => {
        const result = await copyShareLinkAction(form).catch((error: unknown) => {
          none(error);
          throw error;
        });
        const { url } = result;
        if (!url) none(new Error("no link"));
        else found(url.startsWith("/") ? `${window.location.origin}${url}` : url);
        return result;
      });
    });
    void copy(address).then(async (copied) =>
      setShown(copied ? null : await address.catch(() => null)),
    );
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={copyLink}
          pending={pending}
          aria-label={`Copy link: ${label}`}
        >
          {pending ? "Copying…" : "Copy link"}
        </Button>
      </div>
      {shown ? (
        <code className="block rounded-md border border-border-strong bg-sunken px-3 py-2 font-mono text-[13px] break-all select-all">
          {shown}
        </code>
      ) : null}
    </div>
  );
}
