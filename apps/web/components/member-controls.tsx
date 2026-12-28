"use client";

import type { MembershipRole } from "@backcast/db";
import { Alert, Button, Select } from "@backcast/ui";
import { useActionState } from "react";
import type { MemberActionState } from "../app/(app)/w/[slug]/settings/members/actions.ts";
import { ROLE_COPY, type BrandOption } from "../lib/members.ts";
import { BrandAccessFields } from "./brand-access-fields.tsx";

type Action = (prev: MemberActionState, form: FormData) => Promise<MemberActionState>;

/** An owner's control for one member's role. */
export function RoleForm({
  action,
  role,
  name,
  id,
}: {
  action: Action;
  role: MembershipRole;
  name: string;
  id: string;
}) {
  const [state, formAction, pending] = useActionState<MemberActionState, FormData>(action, {});
  return (
    <form action={formAction} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${id}-role`} className="sr-only">
          Role for {name}
        </label>
        <Select id={`${id}-role`} name="role" defaultValue={role}>
          {(["owner", "admin", "member"] as const).map((r) => (
            <option key={r} value={r}>
              {ROLE_COPY[r].label}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary" size="sm" pending={pending}>
          Change role
        </Button>
      </div>
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
    </form>
  );
}

/**
 * An owner's control for one member's role and brands together (ADR 0060), where the workspace may
 * hold people to some brands, or someone already is. `warns` says what narrowing may revoke.
 */
export function AccessForm({
  action,
  role,
  roles,
  brands,
  picked,
  name,
  id,
  warns,
}: {
  action: Action;
  role: MembershipRole;
  roles: readonly MembershipRole[];
  /** The brands that can be given. */
  brands: readonly BrandOption[];
  /** The brands they have; null for every one. */
  picked: readonly string[] | null;
  name: string;
  id: string;
  warns: string | null;
}) {
  const [state, formAction, pending] = useActionState<MemberActionState, FormData>(action, {});
  return (
    <details className="group">
      <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-action hover:bg-canvas [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">
          Change access…<span className="sr-only"> for {name}</span>
        </span>
        <span className="hidden group-open:inline">Close</span>
      </summary>
      <form
        action={formAction}
        aria-label={`Access for ${name}`}
        className="mt-2 flex flex-col gap-4"
      >
        <BrandAccessFields
          id={id}
          roles={roles}
          role={role}
          brands={brands}
          picked={picked}
          roleLabel={`Role for ${name}`}
          {...(state.field === "brands" ? { invalid: true, errorId: `${id}-access-error` } : {})}
        />
        {warns ? <p className="text-sm text-text-2">{warns}</p> : null}
        {state.error ? (
          <Alert tone="danger" role="alert" id={`${id}-access-error`}>
            {state.error}
          </Alert>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="secondary" size="sm" pending={pending}>
            Save access
          </Button>
          <span role="status" className="text-sm text-text-2">
            {pending ? "" : (state.saved ?? "")}
          </span>
        </div>
      </form>
    </details>
  );
}

/**
 * Removes someone, or lets a person leave, after a second click. `revokes` says what they made that
 * stops working with it (accessEnding), or null.
 */
export function RemoveForm({
  action,
  self,
  name,
  id,
  revokes = null,
}: {
  action: Action;
  self: boolean;
  name: string;
  id: string;
  revokes?: string | null;
}) {
  const [state, formAction, pending] = useActionState<MemberActionState, FormData>(action, {});
  return (
    <details className="group">
      <summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-sm px-3 text-[13px] font-semibold text-danger hover:bg-danger-bg [&::-webkit-details-marker]:hidden">
        <span className="group-open:hidden">{self ? "Leave…" : "Remove…"}</span>
        <span className="hidden group-open:inline">Cancel</span>
      </summary>
      <form action={formAction} className="mt-2 flex flex-col gap-2">
        <p id={`${id}-remove`} className="text-sm text-text-2">
          {self
            ? "Leave this workspace? You'll need a new invitation to come back."
            : `Remove ${name}? They lose access to this workspace at once.`}
          {revokes ? ` ${revokes}` : null}
        </p>
        {state.error ? (
          <Alert tone="danger" role="alert">
            {state.error}
          </Alert>
        ) : null}
        <div>
          <Button
            type="submit"
            variant="danger"
            size="sm"
            pending={pending}
            aria-describedby={`${id}-remove`}
          >
            {self ? "Leave workspace" : `Remove ${name}`}
          </Button>
        </div>
      </form>
    </details>
  );
}
