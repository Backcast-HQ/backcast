"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import { useActionState } from "react";
import type { BrandSettingsState } from "../app/(app)/w/[slug]/b/[brandId]/settings/actions.ts";
import { BusinessTypeChoice } from "./business-type-choice.tsx";

type Action = (prev: BrandSettingsState, form: FormData) => Promise<BrandSettingsState>;

/** A brand's name and kind of business, for owners and admins. */
export function BrandSettingsForm({
  action,
  name,
  businessType,
}: {
  action: Action;
  name: string;
  businessType: string;
}) {
  const [state, formAction, pending] = useActionState<BrandSettingsState, FormData>(action, {});
  const values = state.values ?? { name, businessType };
  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
        </Alert>
      ) : state.saved ? (
        <Alert tone="info" role="status">
          Saved.
        </Alert>
      ) : null}
      <Field id="name" label="Brand name">
        <Input
          id="name"
          name="name"
          required
          maxLength={200}
          autoComplete="off"
          defaultValue={values.name}
          aria-invalid={state.field === "name" || undefined}
          aria-describedby={state.field === "name" ? "form-error" : undefined}
        />
      </Field>
      <BusinessTypeChoice
        key={values.businessType}
        value={values.businessType}
        invalid={state.field === "businessType"}
      />
      <Button type="submit" disabled={pending} className="mt-1 w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
