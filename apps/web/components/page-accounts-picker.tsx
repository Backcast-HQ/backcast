"use client";

import { Alert, Badge, Button } from "@backcast/ui";
import { useState } from "react";
import {
  connectPageAccountsAction,
  type PickFormState,
} from "../app/(app)/w/[slug]/b/[brandId]/connections/new/actions.ts";
import type { PickableAccount } from "./account-picker.tsx";
import { useFormAction } from "../lib/use-action.ts";

/** A Facebook Page the login reaches, with the Instagram professional account linked to it. */
export interface PageWithInstagram {
  page: PickableAccount;
  instagram: PickableAccount | null;
}

const plural = (n: number) => (n === 1 ? "account" : "accounts");

/** One account's box: `<login>:<account>`, disabled where this login already serves it. */
function AccountBox({
  loginId,
  account,
  label,
  checked,
  onChange,
}: {
  loginId: string;
  account: PickableAccount;
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  const served = account.connected === "login";
  return (
    <label
      className={
        served
          ? "flex min-h-12 items-center gap-3 rounded-md px-2 py-2"
          : "flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-canvas"
      }
    >
      <input
        type="checkbox"
        name="pick"
        value={`${loginId}:${account.id}`}
        disabled={served}
        checked={served || checked}
        onChange={(e) => onChange(e.target.checked)}
        className="size-4 shrink-0 accent-(--action)"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-xs text-muted">{label}</span>
          <span className="text-sm font-medium break-words">{account.name}</span>
          {account.connected ? <Badge tone="success">Connected</Badge> : null}
        </span>
        <span className="text-xs wrap-anywhere text-muted">{account.detail}</span>
        {account.zoneNote ? <span className="text-xs text-text-2">{account.zoneNote}</span> : null}
        {served ? (
          <span className="text-xs text-text-2">Already connected with this login.</span>
        ) : account.connected === "other" ? (
          <span className="text-xs text-text-2">
            Already connected. Ticking it adds this login to it as another way in.
          </span>
        ) : null}
      </span>
    </label>
  );
}

/**
 * A Meta sign-in's Pages, each with its linked Instagram account offered beside it (ADR 0046), in
 * one form: every ticked Page and Instagram account becomes its own connection, its own source.
 * Works without JavaScript too.
 */
export function PageAccountsPicker({
  slug,
  brandId,
  pageLoginId,
  instagramLoginId,
  pages,
}: {
  slug: string;
  brandId: string;
  pageLoginId: string;
  instagramLoginId: string;
  pages: readonly PageWithInstagram[];
}) {
  const { state, pending, form } = useFormAction<PickFormState>(connectPageAccountsAction);
  const open = pages.flatMap((p) => [
    ...(p.page.connected !== "login" ? [`${pageLoginId}:${p.page.id}`] : []),
    ...(p.instagram && p.instagram.connected !== "login"
      ? [`${instagramLoginId}:${p.instagram.id}`]
      : []),
  ]);
  // A login that reaches one Page starts with it (and its Instagram account) ticked.
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(pages.length === 1 ? open : []),
  );
  // After a submission only the failed ones stay ticked; the boxes are drawn afresh to show it.
  const [seen, setSeen] = useState(state);
  const [round, setRound] = useState(0);
  if (seen !== state) {
    setSeen(state);
    setRound(round + 1);
    if (state.accountIds) setSelected(new Set(state.accountIds));
  }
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
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Pages and their Instagram accounts</legend>
        <ul
          key={round}
          className="divide-y divide-sunken rounded-lg border border-border bg-surface"
        >
          {pages.map((p) => {
            const pageKey = `${pageLoginId}:${p.page.id}`;
            const instagramKey = p.instagram ? `${instagramLoginId}:${p.instagram.id}` : "";
            return (
              <li key={p.page.id} className="flex flex-col gap-1 px-2 py-2">
                <AccountBox
                  loginId={pageLoginId}
                  account={p.page}
                  label="Facebook Page"
                  checked={selected.has(pageKey)}
                  onChange={(on) => toggle(pageKey, on)}
                />
                {p.instagram ? (
                  <div className="ml-7 border-l border-border pl-2">
                    <AccountBox
                      loginId={instagramLoginId}
                      account={p.instagram}
                      label="Its Instagram"
                      checked={selected.has(instagramKey)}
                      onChange={(on) => toggle(instagramKey, on)}
                    />
                  </div>
                ) : (
                  <p className="ml-7 pl-2 text-xs text-muted">No Instagram account linked.</p>
                )}
              </li>
            );
          })}
        </ul>
      </fieldset>
      <p aria-live="polite" className="text-xs text-muted">
        {selected.size} of {open.length} ticked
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
