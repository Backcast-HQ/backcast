"use client";

import { Alert, Button, cn } from "@backcast/ui";
import Link from "next/link";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { discardDraftAction } from "../app/(app)/w/[slug]/b/[brandId]/fields/draft-actions.ts";
import {
  checkSummary,
  DRAFT_KIND_WORDS,
  draftHref,
  flagRuns,
  flagWords,
  toolWords,
  type ChatDraft,
  type ChatEvent,
  type ChatMessage,
} from "../lib/assistant/chat.ts";

/**
 * A brand's chat with the assistant (ADR 0024). The question goes to /api/assistant with the
 * address of the page it's asked from, for the page's context; the route streams each tool call
 * as it starts and then the checked answer, and numbers that didn't check out are marked in the
 * answer. Every answer is a draft, labeled as AI with its model.
 */
export function AssistantChat({
  slug,
  brandId,
  brandName,
  conversationId,
  messages: saved,
  onAnswered,
  onLeave,
  fieldsHref,
}: {
  slug: string;
  brandId: string;
  brandName: string;
  conversationId: string | null;
  messages: ChatMessage[];
  /** Told after each answer, with its conversation (new, for the first question). */
  onAnswered?: (conversationId: string) => void;
  /** Told when a link takes the person to another page, such as a draft's: the panel closes. */
  onLeave?: () => void;
  /** The brand's Fields page, where a draft's card opens it; the workspace's own path for it. */
  fieldsHref?: string;
}) {
  const [messages, setMessages] = useState(saved);
  const [current, setCurrent] = useState(conversationId);
  const [asking, setAsking] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const fieldId = useId();
  // The latest message, or the progress, stays in view as the conversation grows.
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages.length, asking]);
  // Whether this chat is still the one shown: one replaced (New, another conversation) before its
  // answer arrived lets the answer land in its own conversation, server side, and tells nobody.
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function send(question: string) {
    setError(null);
    setAsking([]);
    const mine: ChatMessage = {
      id: `you-${Date.now()}`,
      role: "user",
      text: question,
      byModel: false,
      model: null,
      toolCalls: [],
      check: null,
    };
    setMessages((m) => [...m, mine]);
    let refused: string | null = null;
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          slug,
          brandId,
          conversationId: current,
          question,
          // The page behind the chat, for its context: the period it shows, the report open.
          page: `${window.location.pathname}${window.location.search}`,
        }),
      });
      if (!response.body) throw new Error("no body");
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const event = JSON.parse(line) as ChatEvent;
          if (event.type === "tool") setAsking((t) => [...(t ?? []), event.tool]);
          else if (event.type === "refused") refused = event.message;
          else {
            setMessages((m) => [...m, event.message]);
            setCurrent(event.conversationId);
            if (shown.current) onAnswered?.(event.conversationId);
          }
        }
      }
      if (buffer.trim()) {
        const event = JSON.parse(buffer) as ChatEvent;
        if (event.type === "refused") refused = event.message;
      }
    } catch {
      refused = "The answer didn't arrive. Check your connection and ask again.";
    }
    setAsking(null);
    if (refused) {
      // Nothing was saved: take the question back to the box to ask again.
      setMessages((m) => m.filter((x) => x.id !== mine.id));
      if (field.current) field.current.value = question;
      setError(refused);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = field.current?.value.trim() ?? "";
    if (!question || asking) return;
    if (field.current) field.current.value = "";
    void send(question);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter starts a new line, as in most chats.
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 && !asking ? (
          <p className="text-sm text-text-2">
            Ask about {brandName}&rsquo;s numbers: spend, sales, targets, how a channel is doing.
            Answers come from this brand&rsquo;s data, and every number is checked against it.
          </p>
        ) : (
          <ol aria-label="Conversation" className="flex flex-col gap-4">
            {messages.map((m) => (
              <li key={m.id}>
                {m.role === "user" ? (
                  <Question m={m} />
                ) : (
                  <Answer
                    m={m}
                    target={{
                      slug,
                      brandId,
                      fields: fieldsHref ?? `/w/${slug}/b/${brandId}/fields`,
                    }}
                    {...(onLeave ? { onLeave } : {})}
                  />
                )}
              </li>
            ))}
          </ol>
        )}
        {asking ? (
          <div role="status" className="flex flex-col gap-1 text-sm text-text-2">
            <p>Working on it…</p>
            {asking.length > 0 ? (
              <ul className="flex flex-col gap-0.5 text-[13px] text-muted">
                {asking.map((tool, i) => (
                  <li key={i}>{toolWords(tool)}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        {error ? (
          <Alert tone="danger" role="alert">
            {error}
          </Alert>
        ) : null}
        <div ref={end} />
      </div>
      <form
        onSubmit={onSubmit}
        aria-label="Ask the assistant"
        className="flex flex-col gap-2 border-t border-border px-4 py-3"
      >
        <label htmlFor={fieldId} className="text-sm font-semibold">
          Ask about {brandName}
        </label>
        <textarea
          id={fieldId}
          ref={field}
          name="question"
          rows={2}
          maxLength={4000}
          required
          onKeyDown={onKeyDown}
          placeholder="How did spend compare with last month?"
          className="w-full resize-y rounded-md border border-border-strong bg-surface px-3 py-2 text-base text-text placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action sm:text-sm"
        />
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-muted">Enter sends; Shift+Enter adds a line.</p>
          <Button type="submit" disabled={asking !== null}>
            {asking ? "Asking…" : "Ask"}
          </Button>
        </div>
      </form>
    </div>
  );
}

function Question({ m }: { m: ChatMessage }) {
  return (
    <div className="ml-auto max-w-[85%] rounded-lg bg-sunken px-3 py-2 text-sm whitespace-pre-wrap">
      <span className="sr-only">You: </span>
      {m.text}
    </div>
  );
}

function Answer({
  m,
  target,
  onLeave,
}: {
  m: ChatMessage;
  target: { slug: string; brandId: string; fields: string };
  onLeave?: () => void;
}) {
  const summary = checkSummary(m.check);
  const flagged = m.check?.flagged.length ?? 0;
  return (
    <article
      aria-label={m.byModel ? "Answer, written by AI" : "Note from Backcast"}
      className="flex flex-col gap-2 rounded-lg border border-border bg-surface px-3 py-3"
    >
      <p className="text-xs text-muted">
        {m.byModel ? `Written by AI · ${m.model ?? "model"} · Draft` : "From Backcast"}
      </p>
      <p className="text-sm whitespace-pre-wrap">
        {flagRuns(m.text, m.check?.flagged ?? []).map((run, i) =>
          run.flagged ? (
            <mark
              key={i}
              className="rounded-sm bg-warning-bg px-0.5 text-warning-text underline decoration-warning decoration-dotted underline-offset-2"
            >
              {run.text}
              <span className="sr-only"> {flagWords(run.reason)}</span>
            </mark>
          ) : (
            <span key={i}>{run.text}</span>
          ),
        )}
      </p>
      {summary ? (
        <p
          className={cn(
            "text-xs",
            flagged > 0 || m.check?.stale ? "text-warning-text" : "text-muted",
          )}
        >
          {summary}
        </p>
      ) : null}
      {m.drafts?.map((d) => (
        <DraftCard key={d.id} draft={d} target={target} {...(onLeave ? { onLeave } : {})} />
      ))}
      {m.toolCalls.length > 0 ? (
        <details className="text-xs text-text-2">
          <summary className="cursor-pointer py-1 font-semibold">
            {m.toolCalls.length === 1 ? "1 tool call" : `${m.toolCalls.length} tool calls`}
          </summary>
          <ol className="mt-1 flex flex-col gap-2">
            {m.toolCalls.map((c, i) => (
              <li key={i} className="flex flex-col gap-0.5">
                <span>{toolWords(c.tool)}</span>
                <code className="block overflow-x-auto rounded-sm bg-sunken px-2 py-1 font-mono text-[11px] whitespace-pre">
                  {c.tool} {JSON.stringify(c.input)}
                </code>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </article>
  );
}

/**
 * A draft the answer made (ADR 0037): labeled as AI, with its name and summary as the model wrote
 * them, **Open** to review and accept it on the Fields page, and **Discard**.
 */
function DraftCard({
  draft,
  target,
  onLeave,
}: {
  draft: ChatDraft;
  target: { slug: string; brandId: string; fields: string };
  onLeave?: () => void;
}) {
  const [state, setState] = useState<"open" | "discarded">("open");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <section
      aria-label={`AI draft: ${draft.label}`}
      className="flex flex-col gap-1.5 rounded-md border border-warning-border bg-sunken px-3 py-2"
    >
      <p className="text-xs font-semibold text-warning-text">
        AI draft · {DRAFT_KIND_WORDS[draft.kind]}
      </p>
      <p className="text-sm font-semibold">{draft.label}</p>
      <p className="text-xs whitespace-pre-wrap text-text-2">{draft.summary}</p>
      {draft.flagged > 0 ? (
        <p className="text-xs text-warning-text">
          {draft.flagged === 1
            ? "1 number in it couldn't be checked."
            : `${draft.flagged} numbers in it couldn't be checked.`}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
      {state === "discarded" ? (
        <p role="status" className="text-xs text-muted">
          Discarded.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button asChild size="sm">
            <Link href={draftHref(target.fields, draft)} onClick={() => onLeave?.()}>
              Open
            </Link>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                setError(null);
                const result = await discardDraftAction(
                  target.slug,
                  target.brandId,
                  draft.id,
                ).catch(() => ({ error: "It wasn't discarded. Try again." }));
                if (result.error) setError(result.error);
                else setState("discarded");
              })
            }
          >
            {pending ? "Discarding…" : "Discard"}
          </Button>
        </div>
      )}
    </section>
  );
}
