"use client";

import { Button } from "@backcast/ui";
import { useState, useTransition } from "react";
import {
  copyShareLinkAction,
  type CopyShareLinkResult,
} from "../app/(app)/w/[slug]/b/[brandId]/sharing/actions.ts";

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
  const [pending, start] = useTransition();
  const [said, setSaid] = useState<string>("");
  const [shown, setShown] = useState<string | null>(null);
  const copy = () => {
    const form = new FormData();
    form.set("slug", slug);
    form.set("brandId", brandId);
    form.set("linkId", linkId);
    // Asked for inside the click, so Safari still counts the copy as the person's own: the
    // clipboard takes a promise of the text, which the server action fills in. The action is
    // called outside the transition, which is fine while it revalidates nothing.
    const fetched = copyShareLinkAction(form).then(
      (result) => result,
      (): CopyShareLinkResult => ({ error: "Couldn't fetch the link. Try again." }),
    );
    const text = fetched.then((result) => {
      if ("error" in result) throw new Error(result.error);
      return result.url.startsWith("/") ? `${window.location.origin}${result.url}` : result.url;
    });
    start(async () => {
      try {
        if (typeof ClipboardItem === "undefined") {
          await navigator.clipboard.writeText(await text);
        } else {
          const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
          await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
        }
        setShown(null);
        setSaid("Copied to the clipboard.");
      } catch {
        const result = await fetched;
        if ("error" in result) {
          setShown(null);
          setSaid(result.error);
          return;
        }
        setShown(await text);
        setSaid("Couldn't copy. Select the link and copy it yourself.");
      }
    });
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={copy}
          disabled={pending}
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
      <span role="status" className="text-xs text-muted">
        {said}
      </span>
    </div>
  );
}
