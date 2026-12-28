"use client";

import { Alert, Badge, Button, Field, Input } from "@backcast/ui";
import Link from "next/link";
import { useActionState, useState, useSyncExternalStore } from "react";
import {
  connectAccountsAction,
  type PickFormState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";
import { matchesAccount, SEARCH_FROM } from "../lib/account-search.ts";

export interface PickableAccount {
  id: string;
  /** As the platform names it: shown as text, never markup. */
  name: string;
  detail: string;
  /** Set when the account counts its days in another zone than the brand's (ADR 0028). */
  zoneNote: string | null;
  /**
   * The brand already has a connection to it. `login`: this login already serves it, so there's
   * nothing to do and it can't be ticked. `other`: this login doesn't, and ticking it adds this
   * login to it as another way in.
   */
  connected: "login" | "other" | null;
}

interface Target {
  slug: string;
  brandId: string;
  provider: string;
  loginId: string;
}

function Hidden({ target }: { target: Target }) {
  return Object.entries(target).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
}

const plural = (n: number) => (n === 1 ? "account" : "accounts");

// True once the page runs in the browser: before then (or without JavaScript) the server's check
// answers an empty submission, so the button isn't disabled on a count that can't change.
const noop = () => () => {};
const useLive = () =>
  useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );

/**
 * The accounts a login reaches, to tick as many as belong to the brand: each becomes its own
 * connection. Long lists get a search box, which narrows the list without unticking anything
 * hidden. Checkboxes in a form, so it works without JavaScript too.
 */
export function AccountPicker({
  accounts,
  ...target
}: Target & { accounts: readonly PickableAccount[] }) {
  const [state, action, pending] = useActionState<PickFormState, FormData>(
    connectAccountsAction,
    {},
  );
  const [query, setQuery] = useState("");
  // The ones a tick can do something with.
  const open = accounts.filter((a) => a.connected !== "login");
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(open.length === 1 && open[0] ? [open[0].id] : []),
  );
  // After a submission, only the accounts that failed stay ticked. React resets the form after
  // an action, so the checkboxes are drawn afresh (`round`) to show what's ticked again.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (seen !== state) {
    setSeen(state);
    setRound(round + 1);
    if (state.accountIds) setSelected(new Set(state.accountIds));
  }
  const shown = accounts.filter((a) => matchesAccount(a, query));
  const shownOpen = shown.filter((a) => a.connected !== "login");
  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const allShownTicked = shownOpen.length > 0 && shownOpen.every((a) => selected.has(a.id));
  const tickShown = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const a of shownOpen) {
        if (allShownTicked) next.delete(a.id);
        else next.add(a.id);
      }
      return next;
    });
  const count = selected.size;
  const live = useLive();
  // Why the button can't be pressed yet, said beside it rather than after a submit.
  const hint =
    count > 0 || !live
      ? null
      : open.length === 0
        ? "Every account here is already connected with this login."
        : "Tick at least one account to connect.";

  return (
    <form action={action} className="flex flex-col gap-4">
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
          {state.addedHref ? (
            <p className="text-sm text-text-2">
              <Link href={state.addedHref} className="text-action underline underline-offset-2">
                {state.results.filter((r) => r.ok).length === 1
                  ? "See the new connection"
                  : "See the new connections"}
              </Link>{" "}
              on the Connections page, or try the others again below.
            </p>
          ) : null}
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
      <Hidden target={target} />
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend className="mb-2 text-sm font-medium">Accounts</legend>
        {accounts.length >= SEARCH_FROM ? (
          <Field id="account-search" label="Search accounts" help="By name or ID.">
            <Input
              // Names no form, so it isn't sent, and React's reset after an action leaves it (and
              // the focus in it) alone.
              form="account-search-only"
              id="account-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              aria-describedby="account-search-help"
              aria-controls="account-list"
            />
          </Field>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p aria-live="polite" className="text-xs text-muted">
            {count} of {open.length} ticked
            {query.trim() ? ` · ${shown.length} shown` : ""}
          </p>
          {open.length > 1 && shownOpen.length > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={tickShown}>
              {allShownTicked ? "Untick" : "Tick"} {query.trim() ? "these" : "all"}
            </Button>
          ) : null}
        </div>
        <ul
          key={round}
          id="account-list"
          className="sm:max-h-[28rem] divide-y divide-sunken sm:overflow-y-auto rounded-lg border border-border bg-surface"
        >
          {accounts.map((a) => (
            // Hidden, not removed, so a ticked account the search hides is still sent.
            <li key={a.id} hidden={!shown.includes(a)}>
              <label
                className={
                  a.connected === "login"
                    ? "flex min-h-14 items-center gap-3 bg-canvas px-4 py-2.5"
                    : "flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2.5 hover:bg-canvas"
                }
              >
                <input
                  type="checkbox"
                  name="accountId"
                  value={a.id}
                  // Nothing to do: this login already serves it. Shown ticked, as it's in.
                  disabled={a.connected === "login"}
                  checked={a.connected === "login" || selected.has(a.id)}
                  onChange={(e) => toggle(a.id, e.target.checked)}
                  className="size-4 shrink-0 accent-(--action)"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-px">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-medium break-words">{a.name}</span>
                    {a.connected ? <Badge tone="success">Connected</Badge> : null}
                  </span>
                  <span className="text-xs wrap-anywhere text-muted">{a.detail}</span>
                  {a.zoneNote ? <span className="text-xs text-text-2">{a.zoneNote}</span> : null}
                  {a.connected === "login" ? (
                    <span className="text-xs text-text-2">Already connected with this login.</span>
                  ) : a.connected === "other" ? (
                    <span className="text-xs text-text-2">
                      Already connected. Ticking it adds this login to it as another way in.
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {shown.length === 0 ? (
          <p className="text-sm text-text-2">
            No account matches that search. Clear it to see them all, or type the ID below.
          </p>
        ) : null}
      </fieldset>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <Button
          type="submit"
          disabled={hint !== null}
          pending={pending}
          aria-describedby={hint ? "connect-hint" : undefined}
          className="sm:self-start"
        >
          {pending
            ? `Connecting ${count} ${plural(count)}…`
            : count > 0
              ? `Connect ${count} ${plural(count)}`
              : "Connect accounts"}
        </Button>
        {hint ? (
          <p id="connect-hint" className="text-sm text-text-2">
            {hint}
          </p>
        ) : null}
      </div>
    </form>
  );
}

/**
 * Connect an account by its ID, for one the platform doesn't list. The connector's own account
 * check proves it before anything is saved.
 */
export function TypedAccountForm({
  label,
  help,
  open,
  ...target
}: Target & { label: string; help: string; open: boolean }) {
  const [state, action, pending] = useActionState<PickFormState, FormData>(
    connectAccountsAction,
    {},
  );
  const failed = Boolean(state.error);
  // React resets the form after an action: the field is drawn afresh to keep what was typed.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (seen !== state) {
    setSeen(state);
    setRound(round + 1);
  }
  return (
    <details open={open || failed} className="group rounded-lg border border-border">
      <summary className="cursor-pointer rounded-lg px-4 py-3 text-sm font-medium hover:bg-canvas">
        {open ? "Type an account ID" : "Type an account ID instead"}
      </summary>
      <form action={action} className="flex flex-col gap-3 border-t border-sunken px-4 py-4">
        <p className="text-sm text-text-2">
          For an account this login can read that isn&apos;t listed. Backcast checks it with the
          platform before connecting it.
        </p>
        <Hidden target={target} />
        <Field id="typed-id" label={label} help={failed ? undefined : help} error={state.error}>
          <Input
            id="typed-id"
            name="typedId"
            required
            autoComplete="off"
            spellCheck={false}
            defaultValue={state.typed ?? ""}
            key={round}
            aria-invalid={failed || undefined}
            aria-describedby={failed ? "typed-id-error" : "typed-id-help"}
          />
        </Field>
        <Button type="submit" variant="secondary" pending={pending} className="sm:self-start">
          {pending ? "Checking…" : "Check and connect"}
        </Button>
      </form>
    </details>
  );
}
