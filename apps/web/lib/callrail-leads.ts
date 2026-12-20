// What the "Leads from CallRail" form on the Conversions page offers and accepts (ADR 0049): which
// calls and which form submissions count as the brand's leads, `leads@callrail`, never added to
// GA4's. Imports no database code, so the form can read it in the browser.
import type { CallRailLeads } from "@backcast/db";

/** The call choices offered, in order. */
export const CALL_CHOICES: readonly { value: CallRailLeads["calls"]; label: string }[] = [
  { value: "none", label: "None" },
  { value: "all_calls", label: "Every inbound call" },
  { value: "first_time_calls", label: "First-time callers" },
  { value: "answered_first_time_calls", label: "Answered calls from first-time callers" },
  { value: "qualified_calls", label: "Calls marked Good lead in CallRail" },
];

export const FORM_CHOICES: readonly { value: CallRailLeads["forms"]; label: string }[] = [
  { value: "none", label: "None" },
  { value: "all_submissions", label: "Every form submission" },
  { value: "first_time_submissions", label: "A visitor's first submission" },
  { value: "qualified_submissions", label: "Submissions marked Good lead in CallRail" },
];

/** What saving the form answers. */
export interface CallRailLeadsState {
  error?: string;
  /** What a successful save says, shown as a toast. */
  done?: string;
}

const isCallRule = (v: unknown): v is CallRailLeads["calls"] =>
  CALL_CHOICES.some((c) => c.value === v);
const isFormRule = (v: unknown): v is CallRailLeads["forms"] =>
  FORM_CHOICES.some((c) => c.value === v);

/** The choice the form sent, or why it can't be saved. */
export function parseCallRailLeads(
  calls: unknown,
  forms: unknown,
): { ok: true; choice: CallRailLeads } | { ok: false; error: string } {
  if (!isCallRule(calls)) {
    return { ok: false, error: "Choose which calls count as leads." };
  }
  if (!isFormRule(forms)) return { ok: false, error: "Choose which form submissions count." };
  return { ok: true, choice: { calls, forms } };
}

/** The saved choice in a sentence, for the Leads half's summary; null when none count. */
export function callRailLeadsWords(choice: CallRailLeads): string | null {
  const calls = choice.calls === "none" ? null : CALL_LABELS[choice.calls];
  const forms = choice.forms === "none" ? null : FORM_LABELS[choice.forms];
  if (calls === null && forms === null) return null;
  return `CallRail leads count ${[calls, forms].filter((x) => x !== null).join(" and ")}.`;
}

const CALL_LABELS: Readonly<Record<Exclude<CallRailLeads["calls"], "none">, string>> = {
  all_calls: "every inbound call",
  first_time_calls: "first-time callers",
  answered_first_time_calls: "answered first-time callers",
  qualified_calls: "calls marked Good lead",
};
const FORM_LABELS: Readonly<Record<Exclude<CallRailLeads["forms"], "none">, string>> = {
  all_submissions: "every form submission",
  first_time_submissions: "first form submissions",
  qualified_submissions: "submissions marked Good lead",
};
