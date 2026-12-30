"use client";

import { useEffect, useRef, useState } from "react";

/**
 * What an emailed link opens (ADR 0065). The link's secret is in the address's fragment, which no
 * server is sent: this takes it out of the address, so it's in no history or bookmark, and asks
 * `open` what it's for, which changes nothing. `undefined` while it's asked; null when the link isn't
 * good any more; "failed" when it couldn't be asked.
 */
export function useLink<T>(open: (token: string) => Promise<T | null>): {
  token: string;
  opened: T | "failed" | null | undefined;
} {
  const [state, setState] = useState<{
    token: string;
    opened: T | "failed" | null | undefined;
  }>({
    token: "",
    opened: undefined,
  });
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    const token = window.location.hash.slice(1);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    if (!token) return setState({ token, opened: null });
    open(token).then(
      (opened) => setState({ token, opened }),
      () => setState({ token, opened: "failed" }),
    );
    // Once, on arrival.
  }, []);
  return state;
}
