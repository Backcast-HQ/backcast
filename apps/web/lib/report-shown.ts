// Which version of a saved report the team's pages show (ADR 0019, draft and publish): the latest
// published version, or, before the first publish, the draft labelled as one. Only the team's own
// pages use this; anything outside the app reads `getPublishedReport` and nothing else.
import { getPublishedReport, getReport, type ScopedTx } from "@backcast/db";

export interface ShownReport {
  id: string;
  name: string;
  /** As stored: read it with `readDefinition`. */
  definition: unknown;
  /** The published version shown; null when it's the draft of a report never published. */
  version: number | null;
  /** When the shown version was published, or the draft last saved. */
  at: Date;
  by: string | null;
}

export async function shownReport(
  tx: ScopedTx,
  brandId: string,
  id: string,
): Promise<ShownReport | null> {
  const published = await getPublishedReport(tx, brandId, id);
  if (published) {
    return {
      id,
      name: published.name,
      definition: published.definition,
      version: published.version,
      at: published.publishedAt,
      by: published.publishedBy,
    };
  }
  const draft = await getReport(tx, brandId, id);
  if (!draft) return null;
  return {
    id,
    name: draft.name,
    definition: draft.definition,
    version: null,
    at: draft.updatedAt,
    by: draft.updatedBy,
  };
}
