"use client";

import { Alert, Badge, Button, Select } from "@backcast/ui";
import { useActionState } from "react";
import {
  mapAccountsAction,
  type MapFormState,
} from "../app/(app)/w/[slug]/settings/integrations/actions.ts";

export interface MappableAccount {
  id: string;
  /** As the platform names it: shown as text, never markup. */
  name: string;
  /** Where it's connected already, in words, or null. */
  connectedIn: string | null;
  /** The brands it can go to, by name. `served`: this login serves it there already. */
  choices: readonly { brandId: string; label: string; does: "add" | "link" | "served" }[];
}

const plural = (n: number) => (n === 1 ? "account" : "accounts");

/**
 * A login's accounts, each with the brand it belongs to: choosing one connects the account to that
 * brand with this login, or adds this login to the brand's existing connection to it. Every account
 * starts on "Don't map", so nothing is connected until the person chooses and submits. A form of
 * native selects, so it works without JavaScript too.
 */
export function AccountMapper({
  slug,
  loginId,
  accounts,
}: {
  slug: string;
  loginId: string;
  accounts: readonly MappableAccount[];
}) {
  const [state, action, pending] = useActionState<MapFormState, FormData>(mapAccountsAction, {});
  const done = state.results?.filter((r) => r.ok).length ?? 0;
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="loginId" value={loginId} />
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      {state.results ? (
        <div role="status" className="flex flex-col gap-2">
          <p className="text-sm font-medium">
            {done} of {state.results.length} {plural(state.results.length)} mapped.
          </p>
          <ul aria-label="What happened" className="flex flex-col gap-2">
            {state.results.map((r) => (
              <li key={`${r.brand}:${r.accountId}`} className="flex flex-col gap-1 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={r.ok ? "success" : "danger"}>
                    {r.ok ? "Connected" : "Not connected"}
                  </Badge>
                  <span className="break-words">
                    {r.name} to {r.brand}
                  </span>
                </span>
                {r.message ? <span className="text-text-2">{r.message}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <ul
        aria-label="Accounts"
        className="flex flex-col divide-y divide-border border-y border-border"
      >
        {accounts.map((a) => {
          const id = `map-${a.id}`;
          return (
            <li
              key={a.id}
              className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
            >
              <div className="flex min-w-0 flex-col gap-0.5">
                <label htmlFor={id} className="text-sm font-semibold break-words">
                  {a.name}
                </label>
                <span id={`${id}-detail`} className="text-xs break-words text-muted">
                  ID {a.id}
                  {a.connectedIn ? ` · Connected for ${a.connectedIn}` : " · Not connected yet"}
                </span>
              </div>
              <Select
                id={id}
                name={`brand:${a.id}`}
                defaultValue=""
                aria-describedby={`${id}-detail`}
                className="sm:w-72 sm:shrink-0"
              >
                <option value="">Don&apos;t map</option>
                {a.choices.map((c) => (
                  <option key={c.brandId} value={c.brandId} disabled={c.does === "served"}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </li>
          );
        })}
      </ul>
      <Button type="submit" disabled={pending} className="sm:self-start">
        {pending ? "Connecting…" : "Map accounts"}
      </Button>
    </form>
  );
}
