"use client";

import { useEffect } from "react";

/**
 * Names the tab on a not-found page. When a page or its layout calls `notFound()`, Next keeps the
 * title of the page that isn't there ("Overview"), and may write it after this has mounted, so
 * this holds the title until the person moves on. It then puts back what Next last wrote, which
 * writes a title only when it differs from its last.
 */
export function NotFoundTitle({ title = "Page not found" }: { title?: string }) {
  useEffect(() => {
    const held = `${title} · Backcast`;
    let written = document.title;
    const hold = () => {
      if (document.title === held) return;
      written = document.title;
      document.title = held;
    };
    hold();
    const observer = new MutationObserver(hold);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (document.title === held) document.title = written;
    };
  }, [title]);
  return null;
}
