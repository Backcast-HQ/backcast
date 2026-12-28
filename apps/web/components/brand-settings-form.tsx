"use client";

import { Alert, Button, Field, Input } from "@backcast/ui";
import type { BrandSettingsState } from "../app/(app)/w/[slug]/b/[brandId]/settings/actions.ts";
import { useFormAction } from "../lib/use-action.ts";

type Action = (prev: BrandSettingsState, form: FormData) => Promise<BrandSettingsState>;

/** A brand's name, for owners and admins. */
export function BrandSettingsForm({ action, name }: { action: Action; name: string }) {
  const { state, pending, form } = useFormAction(action);
  const values = state.values ?? { name };
  return (
    <form {...form} className="flex flex-col gap-4">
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
      <Button type="submit" pending={pending} className="mt-1 w-full sm:w-auto sm:self-start">
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
