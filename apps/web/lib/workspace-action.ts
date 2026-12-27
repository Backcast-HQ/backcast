// The one guard every server action that changes a workspace goes through. A host may make a
// workspace read only (lib/workspace-access.ts); then each action answers with the host's message
// instead of running. test/workspace-actions.test.ts fails if a server action skips the wrapper.
import "server-only";
import { CLIENT_REFUSAL, isClient } from "./clients.ts";
import { currentOperateAs, operateAsRefusal, type OperateAsUse } from "./operate-as.ts";
import { hostServices } from "./plugins.ts";
import { workspaceAccess } from "./workspace-access.ts";
import { deletionLockMessage } from "./workspace-deletion.ts";
import { requireWorkspace, type WorkspaceContext } from "./workspace.ts";

/**
 * The workspace addresses an action's arguments name: a first argument that's a string (the slug,
 * bound by the page), every `slug` in a FormData argument, and a plain object's own `slug`. All of
 * them, not just the first: the action may read a different one than this guard would.
 */
export function actionSlugs(args: readonly unknown[]): string[] {
  const slugs = new Set<string>();
  if (typeof args[0] === "string") slugs.add(args[0]);
  for (const arg of args) {
    if (arg instanceof FormData) {
      for (const value of arg.getAll("slug")) if (typeof value === "string") slugs.add(value);
    } else if (arg !== null && typeof arg === "object" && "slug" in arg) {
      if (typeof arg.slug === "string") slugs.add(arg.slug);
    }
  }
  // An empty slug names no workspace.
  slugs.delete("");
  return [...slugs];
}

export interface WorkspaceActionOptions<A extends unknown[]> {
  /**
   * Runs the action even in a read-only workspace when this says so: leaving, so nobody is stuck
   * in a workspace they can't change.
   */
  allowReadOnly?: (ctx: WorkspaceContext, ...args: A) => boolean;
  /**
   * What the action is to an operate-as session (ADR 0030): "read" if it only reads, so any
   * session may run it; "write" if it's a change a session started with `write` may make. Left
   * out, every session is refused. Never "write" for members and roles, API keys, connection
   * credentials, share links, billing, deleting anything or the person's own settings:
   * test/operate-as-actions.test.ts fails if one is.
   */
  operateAs?: OperateAsUse;
  /**
   * Runs the action even in a workspace scheduled for deletion (ADR 0039) when this says so:
   * canceling the deletion, and leaving. Everything else is refused while it's locked.
   */
  allowLocked?: (ctx: WorkspaceContext, ...args: A) => boolean;
  /**
   * Runs the action for a client (ADR 0060) when this says so: leaving, alone. Without it a client
   * is refused, whatever the action would have checked. test/client-role.test.ts holds the list.
   */
  allowClients?: (ctx: WorkspaceContext, ...args: A) => boolean;
}

/**
 * Wraps a server action that changes a workspace. Before it runs, each workspace its arguments
 * name is checked (membership, then the host's access, both once per request); if any is read
 * only, the action doesn't run and `refused` turns the host's message into what the form shows.
 * It fails closed, host or no host: arguments it can't read a workspace from (no slug, or a list or
 * Map posted where a form belongs, which the action could still read a slug from) are refused.
 */
export function workspaceAction<A extends unknown[], R>(
  refused: (message: string) => NoInfer<R>,
  action: (...args: A) => Promise<R>,
  options: WorkspaceActionOptions<A> = {},
): (...args: A) => Promise<R> {
  return async (...args: A): Promise<R> => {
    // A session as a member is asked first, whatever the host says of the workspace.
    const operating = await currentOperateAs();
    if (operating) {
      const refusal = operateAsRefusal(operating, options.operateAs);
      if (refusal !== null) return refused(refusal);
    }
    // An argument the guard can't read a slug from (a Map or list posted where a form belongs) is
    // refused host or no host: the action could read a locked workspace's slug from it.
    if (!args.every(readableArg)) return refused(UNCHECKED);
    const slugs = actionSlugs(args);
    if (slugs.length === 0) return refused(UNCHECKED);
    // A workspace scheduled for deletion is locked (ADR 0039), host or no host.
    for (const slug of slugs) {
      const ctx = await requireWorkspace(slug);
      // A client changes nothing, in any action that doesn't say otherwise.
      if (isClient(ctx.workspace.role) && !options.allowClients?.(ctx, ...args)) {
        return refused(CLIENT_REFUSAL);
      }
      const after = ctx.workspace.deleteAfter;
      if (after && !(!operating && options.allowLocked?.(ctx, ...args))) {
        return refused(deletionLockMessage(after));
      }
    }
    // With no host service every workspace is full access: nothing to ask.
    if (!hostServices().workspaceAccess) return action(...args);
    for (const slug of slugs) {
      const ctx = await requireWorkspace(slug);
      const access = await workspaceAccess(ctx.workspace.id, ctx.workspace.slug);
      // Leaving a read-only workspace is the member's to do, never a session's.
      const allowed = !operating && options.allowReadOnly?.(ctx, ...args);
      if (access.mode === "read_only" && !allowed) {
        return refused(access.message);
      }
    }
    return action(...args);
  };
}

const UNCHECKED =
  "That change couldn't be checked against this workspace. Reload the page and try again.";

/**
 * An argument the guard reads in full: a primitive, a form, or a plain object (a form's previous
 * state, a draft). Not an array, Map or other object, from which an action's own
 * `Object.fromEntries` or `.get` could read a slug the guard didn't see.
 */
export function readableArg(arg: unknown): boolean {
  if (arg === null || typeof arg !== "object") return typeof arg !== "function";
  if (arg instanceof FormData) return true;
  const proto: unknown = Object.getPrototypeOf(arg);
  return proto === Object.prototype || proto === null;
}

/** The refusal for an action whose form shows `error`. */
export const asError = (message: string) => ({ error: message });

/** The refusal for an action whose form shows `message`. */
export const asMessage = (message: string) => ({ message });

/** The refusal for an action with nothing to show: the page's banner already says why. */
export const nothing = (): void => undefined;
