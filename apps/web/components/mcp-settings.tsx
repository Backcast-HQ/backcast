"use client";

import { Alert, Button, Modal, ModalButtons } from "@backcast/ui";
import { useActionState, useEffect, useState, type ReactNode } from "react";
import {
  regenerateMcpKeyAction,
  turnOnMcpAction,
  type McpKeyState,
} from "../app/(app)/w/[slug]/settings/mcp/actions.ts";
import { MCP_DOCS, mcpClientSetups } from "../lib/mcp-setup.ts";
import { ScopeFields } from "./api-key-form.tsx";

type Brands = readonly { id: string; name: string }[];

/**
 * A dialog that makes the MCP key, then shows it once with each client's setup. It's locked while
 * the key is being made and while it shows, so only Done closes it and drops the token for good.
 */
function KeyDialog({
  title,
  trigger,
  serverUrl,
  children,
}: {
  title: string;
  trigger: (open: () => void) => ReactNode;
  serverUrl: string;
  children: (props: {
    close: () => void;
    onSending: (sending: boolean) => void;
    onMade: (token: string) => void;
  }) => ReactNode;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  return (
    <Modal
      title={token ? "Copy your MCP key now" : title}
      locked={sending || token !== null}
      onClosed={() => {
        setToken(null);
        setSending(false);
        // The page behind has its new state by now: put focus on its heading.
        requestAnimationFrame(() => document.getElementById("mcp-heading")?.focus());
      }}
      trigger={trigger}
    >
      {(close) =>
        token ? (
          <McpKeyShown token={token} serverUrl={serverUrl} onDone={close} />
        ) : (
          children({ close, onSending: setSending, onMade: setToken })
        )
      }
    </Modal>
  );
}

/** Reports a made key and the sending state up to the dialog. */
function useMadeKey(
  state: McpKeyState,
  pending: boolean,
  onSending: (sending: boolean) => void,
  onMade: (token: string) => void,
) {
  useEffect(() => {
    onSending(pending);
  }, [pending]);
  useEffect(() => {
    if (state.token) onMade(state.token);
    // Only a new answer reports a key, never a new onMade.
  }, [state]);
}

/**
 * The MCP tab's key button: "Turn on" while MCP is off, "Make an MCP key" while it's on without
 * one, and "Make a new key" once it has one. One dialog for all three, kept in the same place on
 * the page, so the key it shows stays open when the page behind turns on.
 */
export function McpKeyButton({
  slug,
  brands,
  serverUrl,
  mode,
}: {
  slug: string;
  brands: Brands;
  serverUrl: string;
  mode: "turn-on" | "make-key" | "regenerate";
}) {
  const label = {
    "turn-on": "Turn on",
    "make-key": "Make an MCP key",
    regenerate: "Make a new key",
  };
  const title = {
    "turn-on": "Turn on MCP",
    "make-key": "Make an MCP key",
    regenerate: "Make a new MCP key?",
  };
  // The mode the dialog opened in: the page behind changes mode as soon as the key is made, and the
  // form must stay to hand the key up.
  const [opened, setOpened] = useState(mode);
  return (
    <KeyDialog
      title={title[opened]}
      serverUrl={serverUrl}
      trigger={(open) => (
        <Button
          variant={mode === "regenerate" ? "secondary" : "primary"}
          size={mode === "regenerate" ? "sm" : "md"}
          onClick={() => {
            setOpened(mode);
            open();
          }}
        >
          {label[mode]}
        </Button>
      )}
    >
      {(props) =>
        opened === "regenerate" ? (
          <RegenerateForm slug={slug} {...props} />
        ) : (
          <TurnOnForm slug={slug} brands={brands} {...props} />
        )
      }
    </KeyDialog>
  );
}

function TurnOnForm({
  slug,
  brands,
  close,
  onSending,
  onMade,
}: {
  slug: string;
  brands: Brands;
  close: () => void;
  onSending: (sending: boolean) => void;
  onMade: (token: string) => void;
}) {
  const [state, action, pending] = useActionState<McpKeyState, FormData>(turnOnMcpAction, {});
  useMadeKey(state, pending, onSending, onMade);
  const invalid = (field: "scope" | "visibility") =>
    state.field === field
      ? { "aria-invalid": true as const, "aria-describedby": "mcp-form-error" }
      : {};
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="Turn on MCP">
      {state.error ? (
        <Alert tone="danger" role="alert" id="mcp-form-error">
          {state.error}
        </Alert>
      ) : null}
      <p className="text-sm text-text-2">
        This makes an API key for MCP. Assistants that use it can read, never change, what you pick
        here.
      </p>
      <input type="hidden" name="slug" value={slug} />
      <ScopeFields
        // A fresh start after each answer, from what was picked.
        key={JSON.stringify(state)}
        brands={brands}
        state={state}
        invalid={invalid}
        scopeHelp="A key for one brand lets an assistant read only that brand."
      />
      <label className="flex min-h-10 items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          name="draft"
          defaultChecked={state.draft === true}
          aria-describedby="mcp-draft-help"
          className="mt-0.5 size-5 shrink-0 accent-(--action)"
        />
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">Can draft</span>
          <span id="mcp-draft-help" className="text-xs text-text-2">
            Lets an assistant draft custom metrics for you. A draft changes nothing: you open it on
            the Fields page and accept or discard it. Only while you&apos;re an owner or admin here.
          </span>
        </span>
      </label>
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Turning on…" : "Turn on and make key"}
        </Button>
      </ModalButtons>
    </form>
  );
}

function RegenerateForm({
  slug,
  close,
  onSending,
  onMade,
}: {
  slug: string;
  close: () => void;
  onSending: (sending: boolean) => void;
  onMade: (token: string) => void;
}) {
  const [state, action, pending] = useActionState<McpKeyState, FormData>(
    regenerateMcpKeyAction,
    {},
  );
  useMadeKey(state, pending, onSending, onMade);
  return (
    <form action={action} className="flex flex-col gap-4" aria-label="Make a new MCP key">
      {state.error ? (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      ) : null}
      <input type="hidden" name="slug" value={slug} />
      <p className="text-sm text-text-2">
        The current MCP key stops working at once, and every assistant using it needs the new one.
        The new key reads the same brands and targets.
      </p>
      <ModalButtons onCancel={close} busy={pending}>
        <Button type="submit" disabled={pending}>
          {pending ? "Making key…" : "Make new key"}
        </Button>
      </ModalButtons>
    </form>
  );
}

/** The key, once, and each client's setup with it filled in, each with its own copy button. */
function McpKeyShown({
  token,
  serverUrl,
  onDone,
}: {
  token: string;
  serverUrl: string;
  onDone: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Alert tone="warning">
        <strong className="font-semibold">This key won&apos;t be shown again.</strong> Only a hash
        of it is stored. Copy it, or a setup below, before you close this. If it&apos;s lost, make a
        new key.
      </Alert>
      <Copyable id="mcp-key" label="Your MCP key" text={token} testId="new-mcp-key" />
      <Copyable id="mcp-url" label="Server URL" text={serverUrl} />
      {mcpClientSetups(serverUrl, token).map((s) => (
        <section key={s.id} aria-labelledby={`mcp-${s.id}`} className="flex flex-col gap-1.5">
          <h3 id={`mcp-${s.id}`} className="text-sm font-semibold">
            {s.client}
          </h3>
          <p className="text-xs text-text-2">{s.where}</p>
          <Copyable id={`mcp-${s.id}-code`} label={`${s.client} setup`} text={s.code} block />
        </section>
      ))}
      <p className="text-sm text-text-2">
        <a href={MCP_DOCS} className="text-action underline underline-offset-2">
          How to connect MCP clients
        </a>
      </p>
      <ModalButtons>
        <Button onClick={onDone}>Done</Button>
      </ModalButtons>
    </div>
  );
}

/** Text to copy, with its own Copy button and a polite status for it. */
function Copyable({
  id,
  label,
  text,
  block = false,
  testId,
}: {
  id: string;
  label: string;
  text: string;
  block?: boolean;
  testId?: string;
}) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  const box =
    "rounded-md border border-border-strong bg-sunken px-3 py-2.5 font-mono text-[13px] text-text select-all";
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <span id={`${id}-label`} className="text-[13px] font-medium">
          {label}
        </span>
        <Button variant="secondary" size="sm" onClick={copy}>
          {copied === "yes" ? "Copied" : "Copy"}
          <span className="sr-only"> {label}</span>
        </Button>
      </div>
      {block ? (
        <pre
          // Scrolls sideways on a phone, so it takes focus for the keyboard.
          tabIndex={0}
          className={`${box} overflow-x-auto whitespace-pre`}
        >
          <code>{text}</code>
        </pre>
      ) : (
        <code data-testid={testId} className={`${box} block break-all`}>
          {text}
        </code>
      )}
      <span role="status" className="min-h-4 text-xs text-muted">
        {copied === "yes"
          ? "Copied to the clipboard."
          : copied === "failed"
            ? "Couldn't copy. Select it and copy it yourself."
            : ""}
      </span>
    </div>
  );
}
