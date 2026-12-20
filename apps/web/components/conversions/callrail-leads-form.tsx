"use client";

import type { CallRailLeads } from "@backcast/db";
import { Alert, Button } from "@backcast/ui";
import { useActionState, useRef } from "react";
import { CALL_CHOICES, FORM_CHOICES, type CallRailLeadsState } from "../../lib/callrail-leads.ts";
import { useDone } from "../../lib/use-done.ts";

type Action = (prev: CallRailLeadsState, form: FormData) => Promise<CallRailLeadsState>;

function Choices<V extends string>({
  name,
  legend,
  choices,
  chosen,
}: {
  name: string;
  legend: string;
  choices: readonly { value: V; label: string }[];
  chosen: V;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1.5 text-[13px] font-medium">{legend}</legend>
      {choices.map((c) => (
        <label key={c.value} className="flex min-h-10 items-center gap-2.5 py-1 text-sm">
          <input
            type="radio"
            name={name}
            value={c.value}
            defaultChecked={c.value === chosen}
            className="size-5 shrink-0 accent-(--action)"
          />
          {c.label}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Which CallRail calls and form submissions count as the brand's leads (ADR 0049): one choice for
 * each, saved together. They're CallRail's leads, never added to GA4's.
 */
export function CallRailLeadsForm({ action, chosen }: { action: Action; chosen: CallRailLeads }) {
  const [state, formAction, pending] = useActionState<CallRailLeadsState, FormData>(action, {});
  const form = useRef<HTMLFormElement>(null);
  // A save is confirmed in a toast, never by a message left in the form.
  useDone(state, form);
  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Choices
          name="calls"
          legend="Calls that count"
          choices={CALL_CHOICES}
          chosen={chosen.calls}
        />
        <Choices
          name="forms"
          legend="Form submissions that count"
          choices={FORM_CHOICES}
          chosen={chosen.forms}
        />
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save CallRail leads"}
      </Button>
    </form>
  );
}
