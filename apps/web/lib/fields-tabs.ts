// The Fields page's tabs, one per section, picked by `?tab=` so each is a link of its own and
// the page loads only what the open one shows. Fields, the first, is the page's plain address.

export const FIELDS_TABS = ["fields", "lookups", "metrics", "sources"] as const;
export type FieldsTab = (typeof FIELDS_TABS)[number];

/** Each tab's name, as its section's heading reads. */
export const FIELDS_TAB_LABELS: Readonly<Record<FieldsTab, string>> = {
  fields: "Fields",
  lookups: "Lookups",
  metrics: "Custom metrics",
  sources: "From your sources",
};

/** The tab a `?tab=` value asks for; anything else, or none, is Fields. */
export function fieldsTab(asked: string | string[] | undefined): FieldsTab {
  return FIELDS_TABS.find((t) => t === asked) ?? "fields";
}

/** A tab's address under the Fields page's own (`fields`, with no query of its own). */
export function fieldsTabHref(fields: string, tab: FieldsTab): string {
  return tab === "fields" ? fields : `${fields}?tab=${tab}`;
}

/** The tab an AI draft opens on (ADR 0037): a lookup's on Lookups, a custom metric's on its own. */
export function draftTab(kind: "lookup" | "custom_metric"): FieldsTab {
  return kind === "lookup" ? "lookups" : "metrics";
}
