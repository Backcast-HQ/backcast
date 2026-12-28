"use client";

import { Alert, Button, cn, Icon } from "@backcast/ui";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ChatMessage } from "../lib/assistant/chat.ts";
import { AssistantChat } from "./assistant-chat.tsx";
import { DeleteConversation } from "./assistant-delete.tsx";
import type { ActionResult } from "../lib/action-result.ts";

type Summary = { id: string; title: string };
type Opened = { id: string; title: string; messages: ChatMessage[] };

/** From this width the panel floats over the page's corner; below it, it fills the screen. */
const FLOATING = "(min-width: 640px)";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The assistant on every brand page (ADR 0024, amended): a button at the foot of the screen that
 * opens the chat over the page, the way support chats do. From 640px it's a panel in the corner
 * and the page stays usable beside it; on a phone it fills the screen as a modal dialog. Closing
 * it only hides it, so an answer on its way still arrives, and moving between the brand's pages
 * keeps it as it was. `?assistant=new` or `?assistant=<conversation>` opens it on arrival, for
 * the old Assistant page's links.
 */
export function AssistantLauncher({
  slug,
  brandId,
  brandName,
  model,
  setUpHref,
  fieldsHref,
  deleteAction,
}: {
  slug: string;
  brandId: string;
  brandName: string;
  /** The model that answers, or null when the workspace hasn't set the assistant up. */
  model: string | null;
  /** Where an owner or admin sets it up; null for everyone else. */
  setUpHref: string | null;
  /** The brand's Fields page, where a draft's card opens it (ADR 0037). */
  fieldsHref: string;
  deleteAction: (form: FormData) => Promise<ActionResult>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"chat" | "list">("chat");
  const [list, setList] = useState<Summary[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  // The conversation the chat starts from, and the one it's on (a new one has an id after its
  // first answer). The chat's key changes only when another conversation opens.
  const [shown, setShown] = useState<Opened | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [chatKey, setChatKey] = useState("new-0");
  const [openError, setOpenError] = useState(false);

  const load = useCallback(
    async (c: string | null): Promise<Opened | null> => {
      const q = new URLSearchParams({ slug, brandId });
      if (c) q.set("c", c);
      try {
        const res = await fetch(`/api/assistant/conversations?${q}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { conversations: Summary[]; open: Opened | null };
        setList(body.conversations);
        setLoadError(false);
        return body.open;
      } catch {
        setLoadError(true);
        return null;
      }
    },
    [slug, brandId],
  );

  const focusBox = () =>
    requestAnimationFrame(() => dialog.current?.querySelector("textarea")?.focus());

  const show = useCallback(() => {
    const d = dialog.current;
    if (!d || d.open) return;
    if (matchMedia(FLOATING).matches) d.show();
    else d.showModal();
    setOpen(true);
    focusBox();
    if (model && list === null) void load(null);
  }, [model, list, load]);

  const hide = () => dialog.current?.close();

  function startNew() {
    setShown(null);
    setCurrent(null);
    setOpenError(false);
    setChatKey(`new-${Date.now()}`);
    setView("chat");
    focusBox();
  }

  async function openConversation(id: string) {
    const opened = await load(id);
    // Gone (deleted, or not this brand's), or it didn't load: say so over a new chat.
    if (!opened) {
      startNew();
      setOpenError(true);
      return;
    }
    setOpenError(false);
    setShown(opened);
    setCurrent(opened.id);
    setChatKey(opened.id);
    setView("chat");
    focusBox();
  }

  // An old link to the Assistant page lands here with ?assistant=: open, then drop it from the
  // address so a reload doesn't open it again. Read once, on a full load: the app's own links
  // never navigate to it, and the layout stays mounted across the brand's pages.
  useEffect(() => {
    const url = new URL(window.location.href);
    const asked = url.searchParams.get("assistant");
    if (asked === null) return;
    url.searchParams.delete("assistant");
    window.history.replaceState(null, "", url);
    show();
    if (model && UUID.test(asked)) void openConversation(asked);
    // Once, on arrival.
  }, []);

  const title = current ? (list?.find((c) => c.id === current)?.title ?? shown?.title) : null;

  return (
    <>
      {/* Below 1024px the launcher sits in a bar across the foot of the screen, like the bar at
          the top, so the page scrolls behind it rather than under a floating button. The builder's
          sheet (z-40) covers both while it's open. */}
      <div
        aria-hidden
        data-assistant-bar
        className="fixed inset-x-0 bottom-0 z-30 h-16 border-t border-border bg-sidebar lg:hidden print:hidden"
      />
      <button
        ref={launcher}
        data-assistant-launcher
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={open ? "Close the assistant" : "Assistant"}
        onClick={() => (open ? hide() : show())}
        className="fixed right-4 bottom-2 z-30 inline-flex size-12 items-center justify-center gap-2 rounded-full bg-action font-semibold text-action-text shadow-[0_4px_14px_rgb(var(--shadow-color)/0.25)] transition-colors hover:bg-action-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action motion-reduce:transition-none sm:w-auto sm:px-5 lg:right-6 lg:bottom-6 lg:z-40 print:hidden"
      >
        <Icon name={open ? "close" : "spark"} size={20} />
        <span aria-hidden className="hidden text-sm sm:inline">
          {open ? "Close" : "Assistant"}
        </span>
      </button>
      <dialog
        ref={dialog}
        id={panelId}
        data-assistant-panel
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          // Escape closes the floating panel as it does the phone's modal one; not when it's
          // meant for a dialog opened inside it, such as the delete confirmation.
          const inner = (e.target as Element).closest("dialog");
          if (e.key === "Escape" && inner === dialog.current) {
            e.preventDefault();
            hide();
          }
        }}
        onClose={(e) => {
          if (e.target !== e.currentTarget) return;
          setOpen(false);
          launcher.current?.focus();
        }}
        className={cn(
          "fixed inset-0 z-50 m-0 h-dvh max-h-none w-full max-w-none flex-col overflow-hidden bg-surface p-0 text-text open:flex backdrop:bg-black/50",
          "sm:inset-auto sm:right-4 sm:bottom-20 sm:h-[min(640px,calc(100dvh-7rem))] sm:w-[400px] sm:rounded-lg sm:border sm:border-border sm:shadow-[0_8px_24px_rgb(var(--shadow-color)/0.18)]",
          "lg:right-6 lg:bottom-22 print:hidden",
        )}
      >
        <header className="flex items-center gap-1 border-b border-border py-2 pr-2 pl-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="font-display text-base font-bold">
              Assistant
            </h2>
            <p className="truncate text-xs text-muted">{brandName}</p>
          </div>
          {model ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={view === "list"}
                onClick={() => {
                  // The list as it is now: an answer may have started a conversation since.
                  if (view === "chat") void load(null);
                  setView(view === "list" ? "chat" : "list");
                }}
              >
                Conversations
              </Button>
              {current || view === "list" ? (
                <Button variant="ghost" size="sm" onClick={startNew}>
                  New
                </Button>
              ) : null}
            </>
          ) : null}
          <Button variant="ghost" size="icon" aria-label="Close the assistant" onClick={hide}>
            <Icon name="close" size={20} />
          </Button>
        </header>

        {model === null ? (
          <div className="flex flex-1 flex-col items-start gap-3 overflow-y-auto px-4 py-5">
            <h3 className="font-display text-lg font-bold">The assistant isn&rsquo;t set up</h3>
            <p className="text-sm text-text-2">
              {setUpHref
                ? "Pick a provider and model with your workspace's own key, or a model you run yourself."
                : "An owner or admin of this workspace can set it up with the workspace's own model."}
            </p>
            {setUpHref ? (
              <Button asChild>
                <Link href={setUpHref} onClick={hide}>
                  Set it up
                </Link>
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            <nav
              aria-label="Your conversations"
              hidden={view !== "list"}
              className="flex-1 overflow-y-auto px-2 py-3"
            >
              {loadError ? (
                <div className="px-2">
                  <Alert tone="danger">Your conversations didn&rsquo;t load. Try again.</Alert>
                </div>
              ) : list === null ? (
                <p className="px-2 text-sm text-muted">Loading…</p>
              ) : list.length === 0 ? (
                <p className="px-2 text-sm text-muted">None yet. Only you see yours.</p>
              ) : (
                <ul className="flex flex-col">
                  {list.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        aria-current={c.id === current ? "true" : undefined}
                        onClick={() => void openConversation(c.id)}
                        className={cn(
                          "block w-full truncate rounded-md px-3 py-2.5 text-left text-sm hover:bg-ghost-hover",
                          c.id === current ? "bg-sunken font-semibold" : "text-text-2",
                        )}
                      >
                        {c.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </nav>
            <section
              aria-label="Chat"
              hidden={view !== "chat"}
              className="flex min-h-0 flex-1 flex-col [&[hidden]]:hidden"
            >
              {openError ? (
                <div className="px-4 pt-3">
                  <Alert tone="danger">
                    That conversation didn&rsquo;t open. It may have been deleted.
                  </Alert>
                </div>
              ) : null}
              {current && title ? (
                <div className="flex items-center justify-between gap-2 border-b border-border py-1 pr-2 pl-4">
                  <h3 className="min-w-0 truncate text-sm font-semibold">{title}</h3>
                  <DeleteConversation
                    action={deleteAction}
                    slug={slug}
                    brandId={brandId}
                    conversationId={current}
                    title={title}
                    onDeleted={() => {
                      startNew();
                      void load(null);
                    }}
                  />
                </div>
              ) : null}
              <AssistantChat
                key={chatKey}
                slug={slug}
                brandId={brandId}
                brandName={brandName}
                conversationId={shown?.id ?? null}
                messages={shown?.messages ?? []}
                onLeave={hide}
                fieldsHref={fieldsHref}
                onAnswered={(id) => {
                  setCurrent(id);
                  setOpenError(false);
                  void load(null);
                }}
              />
              <p className="px-4 pb-3 text-xs text-muted">
                Answers are drafts written by AI with {model}. Check a marked number before you pass
                it on. Your conversations are private to you.
              </p>
            </section>
          </>
        )}
      </dialog>
    </>
  );
}
