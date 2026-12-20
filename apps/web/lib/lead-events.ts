// What the "Lead events from Google Analytics" form on the Conversions page accepts: GA4 key event
// names, ticked from the ones the brand's analytics reported or added by hand. The database
// checks the same shape again.

/** A GA4 event name: a letter, then letters, digits and underscores, up to 40 in all. */
export const EVENT_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
export const MAX_LEAD_EVENTS = 50;

/** What saving the lead events form answers. */
export interface LeadEventsState {
  error?: string;
  /** What a successful save says, shown as a toast. */
  done?: string;
}

export type ParsedLeadEvents = { ok: true; events: string[] } | { ok: false; error: string };

/** Ticked names plus typed ones (commas, spaces or new lines between), sorted, once each. */
export function parseLeadEvents(ticked: readonly string[], typed: string): ParsedLeadEvents {
  const names = [...ticked, ...typed.split(/[\s,]+/)].map((n) => n.trim()).filter(Boolean);
  const bad = names.find((n) => !EVENT_NAME.test(n));
  if (bad !== undefined) {
    return {
      ok: false,
      error: `"${bad}" isn't a GA4 event name. Use letters, numbers and underscores, starting with a letter, up to 40.`,
    };
  }
  const events = [...new Set(names)].sort();
  if (events.length > MAX_LEAD_EVENTS) {
    return { ok: false, error: `Choose up to ${MAX_LEAD_EVENTS} events.` };
  }
  return { ok: true, events };
}
