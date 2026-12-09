"use client";

import { Alert, Button } from "@backcast/ui";
import { useActionState } from "react";
import {
  connectAccountAction,
  type ConnectFormState,
} from "../app/(app)/w/[slug]/c/[clientId]/connections/new/actions.ts";

export interface PickableAccount {
  id: string;
  /** As the platform names it: shown as text, never markup. */
  name: string;
  detail: string;
  /** The client already has a connection to it: picking it adds this login to that one. */
  connected: boolean;
}

/** The accounts a login reaches, one to pick. A radio group that works without JavaScript. */
export function AccountPicker({
  slug,
  clientId,
  provider,
  loginId,
  accounts,
}: {
  slug: string;
  clientId: string;
  provider: string;
  loginId: string;
  accounts: readonly PickableAccount[];
}) {
  const [state, action, pending] = useActionState<ConnectFormState, FormData>(
    connectAccountAction,
    {},
  );
  return (
    <form action={action} className="flex flex-col gap-4">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      {Object.entries({ slug, clientId, provider, loginId }).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Account</legend>
        <ul className="divide-y divide-sunken overflow-hidden rounded-lg border border-border bg-surface">
          {accounts.map((a, i) => (
            <li key={a.id}>
              <label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-canvas">
                <input
                  type="radio"
                  name="accountId"
                  value={a.id}
                  required
                  defaultChecked={
                    state.accountId ? state.accountId === a.id : accounts.length === 1 && i === 0
                  }
                  className="size-4 shrink-0 accent-(--action)"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-px">
                  <span className="text-sm font-medium break-words">{a.name}</span>
                  <span className="text-xs break-all text-muted">{a.detail}</span>
                  {a.connected ? (
                    <span className="text-xs text-text-2">
                      Already connected: this login is added to it.
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <Button type="submit" disabled={pending} className="sm:self-start">
        {pending ? "Connecting…" : "Connect account"}
      </Button>
    </form>
  );
}
