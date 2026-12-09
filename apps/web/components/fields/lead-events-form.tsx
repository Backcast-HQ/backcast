"use client";

import { Alert, Button, Field, Icon, Input } from "@backcast/ui";
import { useActionState, useState } from "react";
import { EVENT_NAME, MAX_LEAD_EVENTS, type LeadEventsState } from "../../lib/lead-events.ts";

type Action = (prev: LeadEventsState, form: FormData) => Promise<LeadEventsState>;

/** Why a typed name can't be added, or null when it can. */
function nameProblem(name: string, taken: readonly string[]): string | null {
  if (!EVENT_NAME.test(name)) {
    return `"${name}" isn't a GA4 event name. Use letters, numbers and underscores, starting with a letter, up to 40.`;
  }
  if (taken.includes(name)) return `${name} is already in the list.`;
  if (taken.length >= MAX_LEAD_EVENTS) return `Choose up to ${MAX_LEAD_EVENTS} events.`;
  return null;
}

/**
 * Which GA4 key events count as the brand's leads: tick the ones its analytics reported, or add
 * names it hasn't reported yet, one at a time, each checked as it's added.
 */
export function LeadEventsForm({
  action,
  seen,
  chosen,
  locale,
}: {
  action: Action;
  seen: readonly { name: string; count: number }[];
  chosen: readonly string[];
  locale: string | undefined;
}) {
  const [state, formAction, pending] = useActionState<LeadEventsState, FormData>(action, {});
  const seenNames = new Set(seen.map((e) => e.name));
  const [ticked, setTicked] = useState<string[]>(() => chosen.filter((n) => seenNames.has(n)));
  const [added, setAdded] = useState<string[]>(() => chosen.filter((n) => !seenNames.has(n)));
  const [typing, setTyping] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  // Whether the choice changed since the last save, so "Saved" doesn't sit over unsaved changes.
  const [dirty, setDirty] = useState(false);
  const count = new Intl.NumberFormat(locale);

  const add = () => {
    const name = typing.trim();
    if (name === "") return;
    const why = nameProblem(name, [...ticked, ...added]);
    setProblem(why);
    if (why) return;
    if (seenNames.has(name)) setTicked((t) => [...t, name]);
    else setAdded((a) => [...a, name]);
    setTyping("");
    setDirty(true);
  };
  const error = problem ?? state.error ?? null;

  return (
    <form
      action={formAction}
      onSubmit={() => {
        // The typed name is in this submission already; a good one becomes a chip as it saves.
        const name = typing.trim();
        if (name !== "" && !nameProblem(name, [...ticked, ...added])) add();
        setProblem(null);
        setDirty(false);
      }}
      className="flex flex-col gap-4"
    >
      {ticked.map((name) => (
        <input key={`t-${name}`} type="hidden" name="event" value={name} />
      ))}
      {added.map((name) => (
        <input key={`a-${name}`} type="hidden" name="event" value={name} />
      ))}
      {seen.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1.5 text-[13px] font-medium">
            Key events from Google Analytics, last 90 days
          </legend>
          {seen.map((e) => (
            <label key={e.name} className="flex min-h-10 items-center gap-2.5 py-1 text-sm">
              <input
                type="checkbox"
                checked={ticked.includes(e.name)}
                onChange={(ev) => {
                  setDirty(true);
                  setTicked((t) =>
                    ev.target.checked ? [...t, e.name] : t.filter((n) => n !== e.name),
                  );
                }}
                className="size-5 shrink-0 accent-(--action)"
              />
              <span className="font-mono">{e.name}</span>
              <span className="ml-auto text-xs text-muted tabular">{count.format(e.count)}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className="text-sm text-muted">
          No key events from Google Analytics yet. Connect the brand&apos;s GA4 property, or add the
          event names below.
        </p>
      )}
      {added.length > 0 ? (
        <ul aria-label="Other events" className="flex flex-wrap gap-2">
          {added.map((name) => (
            <li
              key={name}
              className="flex h-9 items-center gap-1 rounded-full border border-border bg-surface pr-1 pl-3 font-mono text-sm"
            >
              {name}
              <button
                type="button"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  setDirty(true);
                  setAdded((a) => a.filter((n) => n !== name));
                }}
                className="flex size-7 items-center justify-center rounded-full text-text-2 hover:bg-ghost-hover"
              >
                <Icon name="close" size={14} strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Field
        id="otherEvent"
        label="Add an event name"
        help="A GA4 key event name it hasn't reported yet, such as form_submit_quote."
      >
        <div className="flex gap-2">
          <Input
            id="otherEvent"
            // A name typed but not added yet is saved too; the server checks it like the rest.
            name="event"
            value={typing}
            onChange={(e) => {
              setTyping(e.target.value);
              setProblem(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            spellCheck={false}
            autoCapitalize="none"
            className="flex-1 font-mono"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? "lead-error otherEvent-help" : "otherEvent-help"}
          />
          <Button type="button" variant="secondary" onClick={add} className="h-10">
            Add
          </Button>
        </div>
      </Field>
      {error ? (
        <Alert tone="danger" role="alert" id="lead-error">
          {error}
        </Alert>
      ) : state.saved && !pending && !dirty ? (
        <p role="status" className="text-sm text-text-2">
          Saved. Leads now count these events.
        </p>
      ) : null}
      <Button type="submit" disabled={pending} className="w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save leads"}
      </Button>
    </form>
  );
}
