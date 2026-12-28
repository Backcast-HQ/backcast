// Asks the assistant one question about one brand (ADR 0024), for the brand's chat panel. The
// answer streams as JSON lines: each tool call as it starts, then the checked answer. Numbers are
// never shown before they're checked, so the answer's text arrives whole, at the end.
import { randomUUID } from "node:crypto";
import { createLogger } from "@backcast/core";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { ask } from "../../../lib/assistant/ask.ts";
import { fromThisSite, type ChatEvent } from "../../../lib/assistant/chat.ts";
import { isClient } from "../../../lib/clients.ts";
import { getDb, getVault } from "../../../lib/db.ts";
import { currentOperateAs, operateAsRefusal } from "../../../lib/operate-as.ts";
import { currentUser } from "../../../lib/session.ts";
import { myWorkspaces, SSO_NEEDED, ssoMissing } from "../../../lib/workspace.ts";
import { workspaceAccess } from "../../../lib/workspace-access.ts";
import { deletionLockMessage } from "../../../lib/workspace-deletion.ts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const log = createLogger({ level: "info" }).child({ route: "/api/assistant" });

// Logged and sent to Sentry (when SENTRY_DSN is set), never with the question, the answer or a key.
function reportError(error: unknown): void {
  // The logger redacts anything that looks like a credential.
  log.error("assistant failed", {
    error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
  });
  if (!process.env.SENTRY_DSN) return;
  void import("@sentry/node").then((Sentry) =>
    Sentry.captureException(error, { extra: { path: "/api/assistant" } }),
  );
}

const Body = z.object({
  slug: z.string().min(1).max(100),
  brandId: z.uuid(),
  conversationId: z.uuid().nullable(),
  question: z.string().max(20_000),
  /** The page asked from, for its context; optional, and ignored when it isn't a brand page. */
  page: z.string().max(2_000).optional(),
});

const refuse = (status: number, message: string) =>
  NextResponse.json({ type: "refused", message } satisfies ChatEvent, { status });

export async function POST(request: NextRequest) {
  if (!fromThisSite(request.headers)) return refuse(403, "Ask from the brand's page.");
  const user = await currentUser();
  if (!user) return refuse(401, "Sign in again to ask.");
  // Asking writes the member's conversation and spends the workspace's allowance: a change, so a
  // read-only session as a member (ADR 0030) can't.
  const operating = await currentOperateAs();
  const refusal = operating && operateAsRefusal(operating, "write");
  if (refusal) return refuse(403, refusal);
  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse(400, "That question couldn't be read. Reload the page.");
  const { slug, brandId, conversationId, question, page } = parsed.data;
  const workspace = (await myWorkspaces(user.id)).find((w) => w.slug === slug);
  // Nor for a client (ADR 0060): asking writes, and spends the team's allowance.
  if (!workspace || isClient(workspace.role)) return refuse(404, "No such brand or conversation.");
  // One that asks for its identity provider (ADR 0064) answers only who came through it.
  if (await ssoMissing(user, workspace)) return refuse(403, SSO_NEEDED);
  // A workspace scheduled for deletion is locked (ADR 0039): its assistant with it.
  if (workspace.deleteAfter) return refuse(423, deletionLockMessage(workspace.deleteAfter));
  // A read-only workspace keeps the assistant (ADR 0024): asking writes only the person's own
  // conversation and its usage row. It drafts nothing, since nothing could accept a draft (ADR 0037).
  const readOnly = (await workspaceAccess(workspace.id, workspace.slug)).mode === "read_only";

  const encoder = new TextEncoder();
  // The person may leave mid-answer: the answer is still saved, and nothing more is sent.
  let gone = false;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      gone = true;
    },
    async start(controller) {
      const send = (event: ChatEvent) => {
        if (gone) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          gone = true;
        }
      };
      try {
        const outcome = await ask(
          { db: getDb(), vault: getVault(), report: reportError },
          {
            workspaceId: workspace.id,
            userId: user.id,
            brandId,
            conversationId,
            question,
            ...(page ? { page } : {}),
            active: user.own,
            readOnly,
            onToolCall: (tool) => send({ type: "tool", tool }),
          },
        );
        if (!outcome.ok) {
          send({ type: "refused", message: outcome.message });
        } else {
          send({
            type: "answer",
            conversationId: outcome.conversationId,
            message: {
              id: randomUUID(),
              role: "assistant",
              text: outcome.text,
              byModel: outcome.byModel,
              model: outcome.byModel ? outcome.model : null,
              toolCalls: outcome.toolCalls,
              check: outcome.check,
              ...(outcome.drafts.length > 0 ? { drafts: outcome.drafts } : {}),
            },
          });
        }
      } catch (error) {
        reportError(error);
        send({ type: "refused", message: "Something went wrong. Try again." });
      } finally {
        if (!gone) {
          try {
            controller.close();
          } catch {
            // Closed from the other end meanwhile.
          }
        }
      }
    },
  });
  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store",
      // Proxies that buffer would hold the progress back until the answer.
      "x-accel-buffering": "no",
    },
  });
}
