"use client";

import { useEffect, useRef } from "react";

/**
 * Takes the token out of the address, so it's in no history or bookmark, and posts it to this host.
 * With no token the post is refused like any other that isn't right. With `on`, signed in already and
 * going on to another host.
 */
export function HandoffForm({ on }: { on?: string }) {
  const form = useRef<HTMLFormElement>(null);
  const token = useRef<HTMLInputElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    if (on) {
      window.location.replace(on);
      return;
    }
    if (sent.current || !form.current || !token.current) return;
    sent.current = true;
    token.current.value = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname);
    form.current.submit();
  }, [on]);
  return (
    <>
      <h1 className="font-display text-2xl font-bold tracking-[-0.02em]">Signing you in</h1>
      <p role="status" className="text-sm text-text-2">
        This takes a moment.
      </p>
      <noscript>
        <p className="text-sm">Turn on JavaScript for this site to finish signing in.</p>
      </noscript>
      <form ref={form} method="post" action="/auth/handoff/finish" className="hidden">
        <input ref={token} type="hidden" name="token" />
      </form>
    </>
  );
}
