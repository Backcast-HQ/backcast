"use client";

import { Field, Select } from "@backcast/ui";
import { useId, useState } from "react";
import {
  hasBrandChoice,
  pickedFor,
  ROLE_COPY,
  roleHelp,
  type Role,
  type BrandOption,
} from "../lib/members.ts";

/**
 * A role and the brands that go with it (ADR 0060), for inviting someone and for changing what they
 * can open: owners and admins have every brand, a member every brand or only those ticked, and a
 * client only those ticked. The form posts `role`, `scope` ("all" or "some") and a `brands` for each
 * one ticked; the server decides again what's allowed.
 */
export function BrandAccessFields({
  id,
  roles,
  role: initialRole,
  brands,
  picked: initialPicked,
  invalid = false,
  errorId,
  roleLabel = "Role",
}: {
  id: string;
  roles: readonly Role[];
  role: Role;
  brands: readonly BrandOption[];
  /** The brands ticked to begin with; null for every brand. */
  picked: readonly string[] | null;
  /** The brands were refused: the error by `errorId` says why. */
  invalid?: boolean;
  errorId?: string;
  roleLabel?: string;
}) {
  const [role, setRole] = useState<Role>(initialRole);
  const [some, setSome] = useState(initialPicked !== null);
  const [picked, setPicked] = useState<readonly string[]>(initialPicked ?? []);
  const listId = useId();
  const listed = role === "client" || (hasBrandChoice(role) && some);
  const describedBy = invalid ? errorId : undefined;
  return (
    <>
      <Field id={`${id}-role`} label={roleLabel} help={roleHelp(role, !listed)}>
        <Select
          id={`${id}-role`}
          value={role}
          onChange={(e) => {
            const next = roles.find((r) => r === e.target.value);
            if (!next) return;
            // An archived brand someone was carrying isn't a client's unless it's ticked for them.
            if (next !== role) setPicked(pickedFor(next, picked, brands));
            setRole(next);
          }}
          aria-describedby={`${id}-role-help`}
        >
          {roles.map((r) => (
            <option key={r} value={r}>
              {ROLE_COPY[r].label}
            </option>
          ))}
        </Select>
      </Field>
      {/* What's sent, whatever the browser does to the controls when the form is submitted. */}
      <input type="hidden" name="role" value={role} />
      <input type="hidden" name="scope" value={listed ? "some" : "all"} />
      {listed ? picked.map((b) => <input key={b} type="hidden" name="brands" value={b} />) : null}
      {role === "member" ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1.5 text-[13px] font-medium">Brands they can open</legend>
          {(
            [
              [false, "Every brand", "Those added later too."],
              [true, "Only some brands", "The others aren't found or listed for them."],
            ] as const
          ).map(([value, label, help]) => (
            <label key={label} className="flex min-h-10 items-start gap-2.5 py-1 text-sm">
              <input
                type="radio"
                checked={some === value}
                onChange={() => setSome(value)}
                className="mt-0.5 size-5 shrink-0 accent-(--action)"
              />
              <span>
                <span className="font-medium">{label}</span>
                <span className="block text-xs text-muted">{help}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {listed ? (
        <fieldset
          className="flex flex-col gap-1.5"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        >
          <legend id={listId} className="mb-1.5 text-[13px] font-medium">
            {role === "client" ? "Brands they can open" : "Which brands"}
          </legend>
          {brands.length === 0 ? (
            <p className="text-sm text-text-2">There are no brands to choose yet.</p>
          ) : (
            <div className="flex max-h-60 flex-col overflow-y-auto rounded-md border border-border-strong p-1">
              {brands.map((b) => (
                <label
                  key={b.id}
                  className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1 text-sm hover:bg-canvas"
                >
                  <input
                    type="checkbox"
                    checked={picked.includes(b.id)}
                    onChange={(e) =>
                      setPicked(
                        e.target.checked ? [...picked, b.id] : picked.filter((p) => p !== b.id),
                      )
                    }
                    className="size-5 shrink-0 accent-(--action)"
                  />
                  <span className="min-w-0 break-words">
                    {b.name}
                    {b.archived ? <span className="text-muted"> (archived)</span> : null}
                  </span>
                </label>
              ))}
            </div>
          )}
          {role === "member" ? (
            <p className="text-xs text-text-2">
              They also see the workspace&apos;s shared fields, lookups and report templates, so
              don&apos;t name clients in those.
            </p>
          ) : null}
        </fieldset>
      ) : null}
    </>
  );
}
