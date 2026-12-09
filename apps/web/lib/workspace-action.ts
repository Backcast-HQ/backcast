// The one guard every server action that changes a workspace goes through. A host may make a
// workspace read only (lib/workspace-access.ts); then each action answers with the host's message
// instead of running. test/workspace-actions.test.ts fails if a server action skips the wrapper.
import "server-only";
import { hostServices } from "./plugins.ts";
import { workspaceAccess } from "./workspace-access.ts";
import { requireWorkspace, type WorkspaceContext } from "./workspace.ts";

/**
 * The workspace addresses an action's arguments name: a first argument that's a string (the slug,
 * bound by the page), and every `slug` in a FormData argument. All of them, not just the first: the
 * action may read a different one of two `slug` fields than this guard would.
 */
export function actionSlugs(args: readonly unknown[]): string[] {
  const slugs = new Set<string>();
  if (typeof args[0] === "string") slugs.add(args[0]);
  for (const arg of args) {
    if (arg instanceof FormData) {
      for (const value of arg.getAll("slug")) if (typeof value === "string") slugs.add(value);
    }
  }
  // An empty slug names no workspace: the action's own checks refuse it.
  slugs.delete("");
  return [...slugs];
}

export interface WorkspaceActionOptions<A extends unknown[]> {
  /**
   * Runs the action even in a read-only workspace when this says so: leaving, so nobody is stuck
   * in a workspace they can't change.
   */
  allowReadOnly?: (ctx: WorkspaceContext, ...args: A) => boolean;
}

/**
 * Wraps a server action that changes a workspace. Before it runs, each workspace its arguments
 * name is checked (membership, then the host's access, both once per request); if any is read
 * only, the action doesn't run and `refused` turns the host's message into what the form shows.
 * An action whose arguments name no workspace runs as it would, and fails its own checks.
 */
export function workspaceAction<A extends unknown[], R>(
  refused: (message: string) => NoInfer<R>,
  action: (...args: A) => Promise<R>,
  options: WorkspaceActionOptions<A> = {},
): (...args: A) => Promise<R> {
  return async (...args: A): Promise<R> => {
    // With no host service every workspace is full access: nothing to ask.
    if (!hostServices().workspaceAccess) return action(...args);
    for (const slug of actionSlugs(args)) {
      const ctx = await requireWorkspace(slug);
      const access = await workspaceAccess(ctx.workspace.id, ctx.workspace.slug);
      if (access.mode === "read_only" && !options.allowReadOnly?.(ctx, ...args)) {
        return refused(access.message);
      }
    }
    return action(...args);
  };
}

/** The refusal for an action whose form shows `error`. */
export const asError = (message: string) => ({ error: message });

/** The refusal for an action whose form shows `message`. */
export const asMessage = (message: string) => ({ message });

/** The refusal for an action with nothing to show: the page's banner already says why. */
export const nothing = (): void => undefined;
