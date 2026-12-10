"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState, useEffect, useRef, useState } from "react";
import type { CreateFormState } from "../app/(app)/create-actions.ts";
import { currentZoneName, slugify } from "../lib/tenancy-names.ts";
import { BusinessTypeChoice } from "./business-type-choice.tsx";

type Action = (prev: CreateFormState, form: FormData) => Promise<CreateFormState>;

const SELECT =
  "h-10 w-full min-w-0 rounded-md border border-border-strong bg-surface px-3 text-sm text-text focus-visible:border-focus focus-visible:shadow-[0_0_0_3px_var(--secondary-hover-border)] focus-visible:outline-none aria-invalid:border-danger";

/**
 * Marks only the field an error is about as invalid, described by the alert at the top (and its
 * own help, if it has some).
 */
function fieldProps(state: CreateFormState, field: string, help?: boolean) {
  const describedBy = [state.field === field ? "form-error" : null, help ? `${field}-help` : null];
  const ids = describedBy.filter(Boolean).join(" ");
  return {
    id: field,
    name: field,
    "aria-invalid": state.field === field ? true : undefined,
    "aria-describedby": ids || undefined,
  };
}

function FormError({ state }: { state: CreateFormState }) {
  return state.error ? (
    <Alert tone="danger" role="alert" id="form-error">
      {state.error}
      {state.action ? (
        <>
          {" "}
          {/* A host's link (checked as safe on the server), maybe to its own pages: a plain link. */}
          <a href={state.action.href} className="font-semibold underline">
            {state.action.label}
          </a>
        </>
      ) : null}
    </Alert>
  ) : null;
}

/** "Create a workspace": a name, and the slug its links use (made from the name if left blank). */
export function WorkspaceForm({
  action,
  domain,
}: {
  action: Action;
  /** With workspace subdomains, the domain each workspace's address sits under. */
  domain?: string | undefined;
}) {
  const [state, formAction, pending] = useActionState<CreateFormState, FormData>(action, {});
  const [name, setName] = useState(state.values?.name ?? "");
  const suggested = slugify(name);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormError state={state} />
      <Field id="name" label="Workspace name">
        <Input
          {...fieldProps(state, "name")}
          required
          maxLength={200}
          autoComplete="organization"
          defaultValue={state.values?.name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field
        id="slug"
        label="Address"
        help={`Used in links, as ${domain ? `address.${domain}` : "/w/address"}. Lowercase letters, numbers and hyphens. Leave it blank to make one from the name.`}
      >
        <Input
          {...fieldProps(state, "slug", true)}
          maxLength={63}
          autoCapitalize="none"
          spellCheck={false}
          placeholder={suggested || undefined}
          defaultValue={state.values?.slug}
          className="font-mono"
        />
      </Field>
      <Button type="submit" disabled={pending} className="mt-1 w-full sm:w-auto sm:self-start">
        {pending ? "Creating workspace…" : "Create workspace"}
      </Button>
    </form>
  );
}

/**
 * "Add a brand": a name, the reporting time zone (the brand's own, which every report uses) and
 * the reporting currency. The zone starts at the browser's own until someone picks one.
 */
export function BrandForm({
  action,
  timeZones,
  currencies,
}: {
  action: Action;
  timeZones: readonly { value: string; label: string }[];
  currencies: readonly { value: string; label: string }[];
}) {
  const [state, formAction, pending] = useActionState<CreateFormState, FormData>(action, {});
  const zone = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const select = zone.current;
    if (!select || state.values?.timeZone) return;
    const local = currentZoneName(Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (timeZones.some((z) => z.value === local)) select.value = local;
  }, [state.values?.timeZone, timeZones]);
  return (
    <form action={formAction} className="flex flex-col gap-4">
      <FormError state={state} />
      <Field id="name" label="Brand name">
        <Input
          {...fieldProps(state, "name")}
          required
          maxLength={200}
          autoComplete="off"
          defaultValue={state.values?.name}
        />
      </Field>
      <BusinessTypeChoice
        value={state.values?.businessType}
        invalid={state.field === "businessType"}
      />
      <Field
        id="timeZone"
        label="Reporting time zone"
        help="Days, weeks and months are counted in this zone, whatever each source uses."
      >
        <select
          ref={zone}
          {...fieldProps(state, "timeZone", true)}
          required
          defaultValue={state.values?.timeZone ?? "UTC"}
          className={SELECT}
        >
          {timeZones.map((z) => (
            <option key={z.value} value={z.value}>
              {z.label}
            </option>
          ))}
        </select>
      </Field>
      <Field
        id="currency"
        label="Reporting currency"
        help="Amounts in other currencies are converted to this one at each day's rate."
      >
        <select
          {...fieldProps(state, "currency", true)}
          required
          defaultValue={state.values?.currency ?? "USD"}
          className={SELECT}
        >
          {currencies.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </Field>
      <Button type="submit" disabled={pending} className="mt-1 w-full sm:w-auto sm:self-start">
        {pending ? "Adding brand…" : "Add brand"}
      </Button>
    </form>
  );
}
