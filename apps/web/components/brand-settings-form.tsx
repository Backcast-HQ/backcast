"use client";

import { Alert, Button, Field, Input, useToast } from "@backcast/ui";
import { useActionState, useEffect } from "react";
import type { BrandSettingsState } from "../app/(app)/w/[slug]/b/[brandId]/settings/actions.ts";

type Action = (prev: BrandSettingsState, form: FormData) => Promise<BrandSettingsState>;

/** A brand's name, for owners and admins. */
export function BrandSettingsForm({ action, name }: { action: Action; name: string }) {
  const [state, formAction, pending] = useActionState<BrandSettingsState, FormData>(action, {});
  const toast = useToast();
  useEffect(() => {
    if (state.saved && !state.error) toast("Brand name saved.");
  }, [state]);
  const values = state.values ?? { name };
  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert" id="form-error">
          {state.error}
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
      <Button type="submit" disabled={pending} className="mt-1 w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
