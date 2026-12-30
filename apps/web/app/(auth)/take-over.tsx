"use client";

import type { LeftBehind, LeftItem } from "@backcast/db";

const LIST = new Intl.ListFormat("en-US");

function Items({ title, items }: { title: string; items: readonly LeftItem[] }) {
  if (items.length === 0) return null;
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="pb-1 text-[13px] font-medium">{title}</legend>
      {items.map((item) => (
        <label key={item.id} className="flex min-h-10 items-center gap-3 text-sm">
          <input
            type="checkbox"
            name="keep"
            value={item.id}
            className="size-4 shrink-0 accent-action"
          />
          <span className="min-w-0 break-words">
            {item.name ?? "No name"}
            <span className="text-muted">
              {" "}
              in {item.workspace}, made{" "}
              {new Date(item.createdAt).toLocaleDateString("en-US", {
                dateStyle: "medium",
                timeZone: "UTC",
              })}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * What taking an account over ends (ADR 0065), inside the form that does it: each key and link it
 * made, with a box to keep the ones the person recognizes, off to start with.
 */
export function TakeOver({ left }: { left: LeftBehind }) {
  const { apiKeys, shareLinks, invitations, workspaces } = left;
  return (
    <div className="flex flex-col gap-3 text-sm text-text-2" data-testid="take-over">
      <p>
        Until now, nobody had shown that this email address was theirs, so we can&apos;t tell
        whether it was you who made the account. Its old password stops working, and everyone using
        it is signed out.
      </p>
      {apiKeys.length + shareLinks.length > 0 ? (
        <>
          <p>
            It also made these, which open your data without signing in. Tick the ones you know and
            want to keep. The rest stop working.
          </p>
          <Items title="Share links" items={shareLinks} />
          <Items title="API keys" items={apiKeys} />
        </>
      ) : null}
      {invitations > 0 ? (
        <p>
          {invitations === 1
            ? "The invitation it sent that nobody has accepted yet is canceled."
            : `The ${invitations} invitations it sent that nobody has accepted yet are canceled.`}
        </p>
      ) : null}
      {workspaces.length > 0 ? (
        <p>
          Some things stay as they are. If you didn&apos;t make this account, look at{" "}
          <span className="break-words">{LIST.format(workspaces)}</span> afterward: who&apos;s in
          it, which platforms are connected, and how its people sign in.
        </p>
      ) : null}
    </div>
  );
}
