"use client";

import { Alert, Button, Field, Icon, Input, Modal, ModalButtons, useToast } from "@backcast/ui";
import { useActionState, useEffect, useId, useState } from "react";
import {
  backfillAction,
  type BackfillState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/actions.ts";
import { BACKFILL_PRESETS, backfillBounds, presetRange } from "../lib/backfill.ts";

interface Target {
  slug: string;
  brandId: string;
  connectionId: string;
  /** The account's name, so each button says which connection it backfills. */
  name: string;
  /** Today in the brand's zone, which the days are counted in. */
  today: string;
}

/**
 * Asks for a range of days to load again, in a dialog: a few quick choices or any two days within
 * twelve months, ending yesterday. Once it's queued the dialog closes, focus returns to the
 * button, and a toast says so.
 */
export function BackfillButton(target: Target) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title="Load days again"
      // Closing while it's being queued would lose the answer: whether it was queued at all.
      locked={sending}
      onClosed={() => setSending(false)}
      trigger={(open) => (
        <Button
          variant="secondary"
          size="sm"
          onClick={open}
          aria-label={`Backfill: ${target.name}`}
          className="self-start"
        >
          <Icon name="calendar" size={14} />
          Backfill…
        </Button>
      )}
    >
      {(close) => (
        <BackfillForm
          {...target}
          onQueued={(text) => {
            toast(text);
            close();
          }}
          onCancel={close}
          onSending={setSending}
        />
      )}
    </Modal>
  );
}

function BackfillForm({
  slug,
  brandId,
  connectionId,
  name,
  today,
  onQueued,
  onCancel,
  onSending,
}: Target & {
  onQueued: (message: string) => void;
  onCancel: () => void;
  onSending: (sending: boolean) => void;
}) {
  const [state, action, pending] = useActionState<BackfillState, FormData>(backfillAction, {});
  const bounds = backfillBounds(today);
  const first = presetRange(BACKFILL_PRESETS[0].days, today);
  const [from, setFrom] = useState(first.from);
  const [to, setTo] = useState(first.to);
  const prefix = useId();
  useEffect(() => {
    onSending(pending);
  }, [pending]);
  // Once per answer: the dialog closes on it.
  useEffect(() => {
    if (state.queued && state.message) onQueued(state.message);
  }, [state]);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="connectionId" value={connectionId} />
      <p className="text-sm text-text-2">
        Reads these days from the platform again for <span className="font-medium">{name}</span> and
        replaces what&apos;s stored for them. Up to twelve months back, through yesterday; each
        platform goes only as far back as it allows.
      </p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-[13px] font-medium">Quick choices</legend>
        <div className="flex flex-wrap gap-2">
          {BACKFILL_PRESETS.map((p) => {
            const range = presetRange(p.days, today);
            const chosen = range.from === from && range.to === to;
            return (
              <Button
                key={p.days}
                type="button"
                variant="secondary"
                size="sm"
                aria-pressed={chosen}
                className={chosen ? "border-action font-semibold" : undefined}
                onClick={() => {
                  setFrom(range.from);
                  setTo(range.to);
                }}
              >
                {p.label}
              </Button>
            );
          })}
        </div>
      </fieldset>
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${prefix}-from`} label="First day">
          <Input
            id={`${prefix}-from`}
            name="from"
            type="date"
            required
            min={bounds.min}
            max={bounds.max}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
        </Field>
        <Field id={`${prefix}-to`} label="Last day">
          <Input
            id={`${prefix}-to`}
            name="to"
            type="date"
            required
            min={bounds.min}
            max={bounds.max}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Field>
      </div>
      {state.message && !state.queued ? (
        <Alert tone="danger" role="alert">
          {state.message}
        </Alert>
      ) : null}
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Queuing…" : "Queue backfill"}
        </Button>
      </ModalButtons>
    </form>
  );
}
