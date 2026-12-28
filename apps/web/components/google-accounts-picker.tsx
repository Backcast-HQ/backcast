"use client";

import { Alert, Badge, Button, Field, Input } from "@backcast/ui";
import { useState } from "react";
import {
  connectGoogleAccountsAction,
  type PickFormState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";
import { matchesAccount, SEARCH_FROM } from "../lib/account-search.ts";
import type { PickableAccount } from "./account-picker.tsx";
import { useFormAction } from "../lib/use-action.ts";

/** One signed-in Google product and the accounts its login lists. */
export interface GoogleProductAccounts {
  loginId: string;
  name: string;
  accounts: readonly PickableAccount[];
}

const plural = (n: number) => (n === 1 ? "account" : "accounts");

/**
 * "Connect Google"'s accounts: a group of checkboxes per signed-in product, in one form, so every
 * product's accounts are connected at once. Each ticked box is `<login>:<account>`. A search box
 * narrows every group when there are many, without unticking what it hides. Works without
 * JavaScript too.
 */
export function GoogleAccountsPicker({
  slug,
  brandId,
  products,
}: {
  slug: string;
  brandId: string;
  products: readonly GoogleProductAccounts[];
}) {
  const { state, pending, form } = useFormAction<PickFormState>(connectGoogleAccountsAction);
  const [query, setQuery] = useState("");
  // A product that lists one account starts with it ticked.
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        products.flatMap((p) =>
          p.accounts.length === 1 && p.accounts[0] ? [`${p.loginId}:${p.accounts[0].id}`] : [],
        ),
      ),
  );
  // After a submission only the failed ones stay ticked; the boxes are drawn afresh to show it.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (seen !== state) {
    setSeen(state);
    setRound(round + 1);
    if (state.accountIds) setSelected(new Set(state.accountIds));
  }
  const total = products.reduce((n, p) => n + p.accounts.length, 0);
  const toggle = (key: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  return (
    <form {...form} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      {state.results ? (
        <div role="status" className="flex flex-col gap-2">
          <p className="text-sm font-medium">
            {state.results.filter((r) => r.ok).length} of {state.results.length}{" "}
            {plural(state.results.length)} connected.
          </p>
          <ul aria-label="What happened" className="flex flex-col gap-2">
            {state.results.map((r) => (
              <li key={r.accountId} className="flex flex-col gap-1 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={r.ok ? "success" : "danger"}>
                    {r.ok ? "Connected" : "Not connected"}
                  </Badge>
                  <span className="break-words">{r.name}</span>
                </span>
                {r.message ? <span className="text-xs text-text-2">{r.message}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="brandId" value={brandId} />
      {total >= SEARCH_FROM ? (
        <Field id="google-account-search" label="Search accounts" help="By name or ID.">
          <Input
            // Names no form, so it isn't sent and survives the reset after an action.
            form="google-account-search-only"
            id="google-account-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-describedby="google-account-search-help"
          />
        </Field>
      ) : null}
      {products.map((p) => {
        const shown = p.accounts.filter((a) => matchesAccount(a, query));
        return (
          <fieldset key={`${p.loginId}-${round}`} className="flex min-w-0 flex-col gap-2">
            <legend className="mb-2 font-display text-base font-semibold">{p.name}</legend>
            <ul className="sm:max-h-[24rem] divide-y divide-sunken sm:overflow-y-auto rounded-lg border border-border bg-surface">
              {p.accounts.map((a) => {
                const key = `${p.loginId}:${a.id}`;
                return (
                  // Hidden, not removed, so a ticked account the search hides is still sent.
                  <li key={a.id} hidden={!shown.includes(a)}>
                    <label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-canvas">
                      <input
                        type="checkbox"
                        name="pick"
                        value={key}
                        checked={selected.has(key)}
                        onChange={(e) => toggle(key, e.target.checked)}
                        className="size-4 shrink-0 accent-(--action)"
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-px">
                        <span className="text-sm font-medium break-words">{a.name}</span>
                        <span className="text-xs wrap-anywhere text-muted">{a.detail}</span>
                        {a.zoneNote ? (
                          <span className="text-xs text-text-2">{a.zoneNote}</span>
                        ) : null}
                        {a.connected ? (
                          <span className="text-xs text-text-2">
                            Already connected: this login is added to it.
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
            {shown.length === 0 ? (
              <p className="text-sm text-text-2">No {p.name} account matches that search.</p>
            ) : null}
          </fieldset>
        );
      })}
      <p aria-live="polite" className="text-xs text-muted">
        {selected.size} of {total} ticked
      </p>
      <Button type="submit" pending={pending} className="sm:self-start">
        {pending
          ? `Connecting ${selected.size} ${plural(selected.size)}…`
          : selected.size > 0
            ? `Connect ${selected.size} ${plural(selected.size)}`
            : "Connect accounts"}
      </Button>
    </form>
  );
}
