"use client";

import { Badge } from "@backcast/ui";
import { createContext, useContext, useState, type ReactNode } from "react";

interface NewMarks {
  marks: ReadonlySet<string>;
  add: (mark: string) => void;
}

const NewMarksContext = createContext<NewMarks>({ marks: new Set(), add: () => {} });

/**
 * Remembers what was made since the page was opened (an API key, an invitation), so its list can
 * mark it "New": the result shows where it belongs, in the list. Client state only: a reload
 * forgets it, as it should.
 */
export function NewMarksProvider({ children }: { children: ReactNode }) {
  const [marks, setMarks] = useState<ReadonlySet<string>>(new Set());
  const add = (mark: string) => setMarks((prev) => new Set(prev).add(mark));
  return <NewMarksContext value={{ marks, add }}>{children}</NewMarksContext>;
}

/** Marks something as new; the provider's `NewBadge` for it shows from then on. */
export function useMarkNew(): (mark: string) => void {
  return useContext(NewMarksContext).add;
}

/** "New", on something made since the page was opened. */
export function NewBadge({ mark }: { mark: string }) {
  const { marks } = useContext(NewMarksContext);
  return marks.has(mark) ? <Badge tone="info">New</Badge> : null;
}
