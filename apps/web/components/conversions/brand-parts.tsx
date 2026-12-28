import { Alert, Button } from "@backcast/ui";
import Link from "next/link";
import type { ReactNode } from "react";
import type { ActionResult } from "../../lib/action-result.ts";
import { ButtonForm } from "../action-forms.tsx";

type Action = (prev: ActionResult, form: FormData) => Promise<ActionResult>;

/**
 * One half of what a brand counts, online sales or leads: its heading, what it counts, the cards
 * that choose its sources, and Remove when the other half is there too, so a brand keeps one.
 */
export function BrandPart({
  id,
  title,
  remove,
  intro,
  children,
}: {
  id: string;
  title: string;
  /** Removes this half, for owners and admins of a brand with both. */
  remove: { label: string; action: Action; removed: string } | null;
  intro: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="flex scroll-mt-20 flex-col gap-4 lg:scroll-mt-4"
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-3">
          <h2 id={`${id}-title`} className="font-display text-xl font-bold">
            {title}
          </h2>
          {remove ? (
            <ButtonForm
              action={remove.action}
              repeatable
              moved={remove.removed}
              label={remove.label}
              button={{ variant: "ghost", className: "h-10" }}
            />
          ) : null}
        </div>
        <p className="max-w-2xl text-sm text-text-2">{intro}</p>
      </div>
      {children}
    </section>
  );
}

/** The half of a brand it doesn't have yet: one button to add it, for owners and admins. */
export function AddPart({
  editable,
  action,
  added,
  label,
  help,
}: {
  editable: boolean;
  action: Action;
  /** What the toast says when it goes on to ask about the Dashboard. */
  added: string;
  label: string;
  help: string;
}) {
  if (!editable) return null;
  return (
    <ButtonForm
      action={action}
      repeatable
      moved={added}
      className="flex flex-col gap-2 rounded-lg border border-dashed border-border-strong p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
      label={label}
      button={{ variant: "secondary", className: "h-10 shrink-0" }}
    >
      <p className="text-sm text-text-2">{help}</p>
    </ButtonForm>
  );
}

/**
 * After a change of type, for a Dashboard someone edited: keep it, or reset it to the new type's
 * starter. Resetting replaces what it shows and publishes at once; what it showed stays in History.
 */
export function DashboardChoice({
  kind,
  changed,
  reset,
  keepHref,
}: {
  kind: string;
  changed: boolean;
  reset: Action;
  keepHref: string;
}) {
  return (
    <section
      aria-labelledby="dashboard-choice"
      className="flex max-w-xl flex-col gap-3 rounded-lg border border-border-strong bg-surface p-5 sm:p-6"
    >
      <h2 id="dashboard-choice" className="text-base font-semibold">
        Reset the Dashboard for {kind}?
      </h2>
      {changed ? (
        <Alert tone="warning" role="alert">
          Nothing was reset: the Dashboard was saved after this choice was shown. Choose again for
          the Dashboard as it is now.
        </Alert>
      ) : null}
      <p className="text-sm text-text-2">
        This brand&apos;s Dashboard was edited, so it still shows what it did before. Resetting it
        to the starter for {kind} replaces its modules, tabs and controls with the starter&apos;s
        and publishes it, so the Overview shows it at once. Your edits aren&apos;t deleted: the
        Dashboard you have now stays in its History, where you can restore it.
      </p>
      <div className="flex flex-wrap gap-2">
        <ButtonForm action={reset} label="Reset to the starter" waiting="Resetting…" />
        <Button variant="secondary" asChild>
          <Link href={keepHref}>Keep my Dashboard</Link>
        </Button>
      </div>
    </section>
  );
}
