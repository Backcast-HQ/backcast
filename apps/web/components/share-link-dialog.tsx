"use client";

import { Alert, Button, Field, Input, Modal, ModalButtons } from "@backcast/ui";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import {
  createShareLinkAction,
  type NewShareLinkState,
} from "../app/(app)/w/[slug]/b/[brandId]/sharing/actions.ts";
import { SHARE_LABEL_MAX } from "../lib/share-link-forms.ts";

/** What the link will show, as hidden fields, and in words for the dialog. */
export type ShareTarget =
  | { kind: "brand_report"; month: string; monthLabel: string }
  | {
      kind: "saved_report";
      reportId: string;
      name: string;
      /** Whether it has a published version, which is what a link shows. */
      published: boolean;
    }
  | {
      kind: "brand_overview";
      range: string;
      compare: string;
      metric: string | null;
      /** "Last month, compared with the previous period". */
      summary: string;
    };

interface Made {
  url: string;
  linkId: string;
}

/**
 * "Share": a dialog that makes a read-only link to this view. Once made, the same dialog shows the
 * link once, with Copy; closing it puts the link away for good. Links are listed where
 * `sharingHref` points (a saved report's own page, under Share links), to copy again or revoke.
 */
export function ShareLinkButton({
  slug,
  brandId,
  target,
  today,
  sharingHref,
  sharingLabel,
}: {
  slug: string;
  brandId: string;
  target: ShareTarget;
  /** Today in the brand's time zone: the earliest day a link can run through. */
  today: string;
  sharingHref: string;
  /** What `sharingHref` is called in the dialog: "Sharing" tab, or "Share links". */
  sharingLabel?: string;
}) {
  const [made, setMade] = useState<Made | null>(null);
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title={
        made
          ? "Your link is ready"
          : target.kind === "saved_report"
            ? "Share this report"
            : "Share a read-only link"
      }
      // Once the link shows, a stray Escape or click outside mustn't lose it: only Done closes it.
      locked={sending || made !== null}
      onClosed={() => {
        setMade(null);
        setSending(false);
      }}
      trigger={(open) => (
        <Button type="button" variant="secondary" className="h-10" onClick={open}>
          Share
        </Button>
      )}
    >
      {(close) =>
        made ? (
          <NewLink
            made={made}
            sharingHref={sharingHref}
            sharingLabel={sharingLabel ?? "Sharing"}
            onDone={close}
          />
        ) : target.kind === "saved_report" && !target.published ? (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-text-2">
              A link shows this report as last published, so publish it first. Open{" "}
              <strong className="font-semibold text-text">Edit</strong>, then select{" "}
              <strong className="font-semibold text-text">Publish</strong>.
            </p>
            <ModalButtons>
              <Button variant="secondary" onClick={close}>
                Close
              </Button>
            </ModalButtons>
          </div>
        ) : (
          <LinkForm
            slug={slug}
            brandId={brandId}
            target={target}
            today={today}
            onCancel={close}
            onSending={setSending}
            onMade={setMade}
          />
        )
      }
    </Modal>
  );
}

function LinkForm({
  slug,
  brandId,
  target,
  today,
  onCancel,
  onSending,
  onMade,
}: {
  slug: string;
  brandId: string;
  target: ShareTarget;
  today: string;
  onCancel: () => void;
  onSending: (sending: boolean) => void;
  onMade: (made: Made) => void;
}) {
  const [state, action, pending] = useActionState<NewShareLinkState, FormData>(
    createShareLinkAction,
    {},
  );
  useEffect(() => {
    onSending(pending);
  }, [pending]);
  useEffect(() => {
    if (state.url && state.linkId) onMade({ url: state.url, linkId: state.linkId });
    // Only a new answer reports a link, never a new onMade.
  }, [state]);
  // An invalid field keeps its own help and adds the error to it.
  const invalid = (field: NewShareLinkState["field"], help: string) =>
    state.field === field
      ? { "aria-invalid": true as const, "aria-describedby": `${help} share-form-error` }
      : { "aria-describedby": help };
  // React resets the form after each answer; what was picked comes back with an error.
  const month = state.month ?? "latest";
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="Share a read-only link">
      {state.error ? (
        <Alert tone="danger" role="alert" id="share-form-error">
          {state.error}
        </Alert>
      ) : null}
      <p className="text-sm text-text-2">
        Anyone with the link sees this view without signing in. It shows shared targets only, never
        internal ones, and nothing else in your workspace.
      </p>
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      <input type="hidden" name="kind" value={target.kind} />
      {target.kind === "saved_report" ? (
        <>
          <input type="hidden" name="reportId" value={target.reportId} />
          <p className="text-sm">
            <span className="font-medium">Shows: </span>
            {target.name} as last published, with every page. Readers can change only the controls
            the report lets them, and a later publish shows through the same link.
          </p>
        </>
      ) : target.kind === "brand_report" ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1.5 text-[13px] font-medium">Month it shows</legend>
          <Choice
            name="month"
            value="latest"
            defaultChecked={month !== target.month}
            label="The latest complete month"
            help="Moves on by itself each month, so one link keeps working."
          />
          <Choice
            name="month"
            value={target.month}
            defaultChecked={month === target.month}
            label={`${target.monthLabel} only`}
            help="Always this month, as it stands."
            invalid={state.field === "month"}
          />
        </fieldset>
      ) : (
        <>
          <input type="hidden" name="range" value={target.range} />
          <input type="hidden" name="compare" value={target.compare} />
          <input type="hidden" name="metric" value={target.metric ?? ""} />
          <p className="text-sm">
            <span className="font-medium">Shows: </span>
            {target.summary}, rolling forward as days finish.
          </p>
        </>
      )}
      <Field id="share-label" label="Label (optional)" help="Who it's for, such as “Board pack”.">
        <Input
          id="share-label"
          name="label"
          maxLength={SHARE_LABEL_MAX}
          autoComplete="off"
          defaultValue={state.label}
          {...invalid("label", "share-label-help")}
        />
      </Field>
      <Field
        id="share-through"
        label="Works through (optional)"
        help="It stops at the end of this day in the brand's time zone. Leave blank for no end."
      >
        <Input
          id="share-through"
          name="through"
          type="date"
          min={today}
          defaultValue={state.through}
          {...invalid("through", "share-through-help")}
        />
      </Field>
      <ModalButtons onCancel={onCancel} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Making link…" : "Make link"}
        </Button>
      </ModalButtons>
    </form>
  );
}

function Choice({
  name,
  value,
  label,
  help,
  defaultChecked,
  invalid = false,
}: {
  name: string;
  value: string;
  label: string;
  help: string;
  defaultChecked?: boolean;
  invalid?: boolean;
}) {
  const id = `share-${name}-${value}`;
  return (
    <div className="flex items-start gap-2.5">
      <input
        type="radio"
        id={id}
        name={name}
        value={value}
        defaultChecked={defaultChecked}
        aria-describedby={invalid ? `${id}-help share-form-error` : `${id}-help`}
        aria-invalid={invalid || undefined}
        className="mt-0.5 size-4 shrink-0 accent-action"
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <span id={`${id}-help`} className="text-xs text-muted">
          {help}
        </span>
      </div>
    </div>
  );
}

/** The new link, shown once, with Copy and Done. */
function NewLink({
  made,
  sharingHref,
  sharingLabel,
  onDone,
}: {
  made: Made;
  sharingHref: string;
  sharingLabel: string;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  // A path is on this host; with workspace subdomains it's already the shared host's full URL.
  const url = made.url.startsWith("/") ? `${window.location.origin}${made.url}` : made.url;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-text-2">
        Anyone with this link can see this view, with shared targets only, until it ends or you
        revoke it. Copy it again or revoke it any time under{" "}
        <Link
          href={sharingHref}
          onClick={(event) => {
            onDone();
            // On the same page, move focus to the list's heading once the dialog has handed focus
            // back, so the jump isn't lost to the Share button.
            if (sharingHref.startsWith("#")) {
              event.preventDefault();
              const id = `${sharingHref.slice(1)}-heading`;
              window.setTimeout(() => {
                const heading = document.getElementById(id);
                heading?.scrollIntoView();
                heading?.focus();
              }, 0);
            }
          }}
          className="text-action underline underline-offset-2"
        >
          {sharingLabel}
        </Link>
        .
      </p>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium">Your link</span>
        <code
          data-testid="new-share-link"
          className="block rounded-md border border-border-strong bg-sunken px-3 py-2.5 font-mono text-[13px] break-all text-text select-all"
        >
          {url}
        </code>
        <span role="status" className="min-h-4 text-xs text-muted">
          {copied === "yes"
            ? "Copied to the clipboard."
            : copied === "failed"
              ? "Couldn't copy. Select the link and copy it yourself."
              : ""}
        </span>
      </div>
      <ModalButtons>
        <Button variant="secondary" onClick={onDone}>
          Done
        </Button>
        <Button onClick={copy}>{copied === "yes" ? "Copied" : "Copy link"}</Button>
      </ModalButtons>
    </div>
  );
}
