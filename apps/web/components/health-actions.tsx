"use client";

import type { ReactNode } from "react";

/**
 * The actions for one Health row. A client element so opening it survives the refresh a pause,
 * sync or backfill causes; a server-rendered disclosure would close again.
 */
export function HealthActions({ name, children }: { name: string; children: ReactNode }) {
  return (
    <details>
      <summary className="cursor-pointer text-sm text-action">
        Actions<span className="sr-only">: {name}</span>
      </summary>
      <div className="mt-3 flex flex-col gap-3">{children}</div>
    </details>
  );
}
