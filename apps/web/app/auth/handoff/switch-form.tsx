"use client";

import { Button } from "@backcast/ui";
import { useEffect, useRef, useState } from "react";

/**
 * Asked before a provider's sign-in replaces the one this browser has (ADR 0064), whichever link began
 * it. The token leaves the address as in handoff-form.tsx, and is posted only by the button.
 */
export function SwitchForm({
  from,
  to,
  workspace,
}: {
  from: string;
  to: string;
  workspace: string;
}) {
  const token = useRef<HTMLInputElement>(null);
  // Sent before the token is in the form, the sign-in would only fail, so the button waits for it.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!token.current || !window.location.hash) return;
    token.current.value = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setReady(true);
  }, []);
  return (
    <>
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Switch accounts?</h1>
      <p className="text-sm break-words text-text-2">
        You&rsquo;re signed in as <strong className="font-semibold text-text">{from}</strong>. To
        open <strong className="font-semibold text-text">{workspace}</strong>, you&rsquo;ll be
        signed out and signed in as <strong className="font-semibold text-text">{to}</strong>.
      </p>
      <form method="post" action="/auth/handoff/finish" className="flex flex-col gap-2">
        <input ref={token} type="hidden" name="token" />
        <input type="hidden" name="switch" value="1" />
        <Button type="submit" disabled={!ready} className="w-full">
          Switch accounts
        </Button>
        <Button asChild variant="secondary" className="w-full">
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/">Stay signed in</a>
        </Button>
      </form>
    </>
  );
}
