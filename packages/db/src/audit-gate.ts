// Whether a workspace's audit log is on (ADR 0061), asked of the host before a transaction opens
// and never inside one. The answer is kept for a minute per workspace in this process.
import { eq } from "drizzle-orm";
import type { AuditActor, AuditContext } from "./audit.ts";
import { workspaces } from "./schema/tenancy.ts";
import type { TenantDatabase } from "./tenant.ts";

/** How long an answer, or its stand-in after a failure, is kept. */
export const AUDIT_ANSWER_MS = 60_000;
/** Workspaces an answer is kept for; past it, the one asked about longest ago is dropped. */
const MAX_ANSWERS = 5_000;

/** A workspace as the host is asked about it. */
interface Workspace {
  id: string;
  slug: string;
}

export interface AuditGateDeps {
  /** Asks the host, failing past a timeout (plugin-api's askAuditLog). Absent: every log is off. */
  ask?: ((workspace: Workspace) => Promise<boolean>) | undefined;
  /** Told of a failed ask. */
  onError: (error: unknown) => void;
  /** The app role's database, to look up a workspace's address when only its id is known. */
  tenant: () => Pick<TenantDatabase, "withWorkspace">;
  now?: () => number;
}

export interface AuditGate {
  /** Whether any workspace could keep a log: false with no host. */
  readonly enabled: boolean;
  /** Whether the workspace keeps a log. Never rejects. Never call it inside a transaction. */
  on(workspace: Workspace): Promise<boolean>;
  /**
   * What withWorkspace takes as `audit` for a change `actor` is about to make: null when the
   * workspace keeps no log. Never call it inside a transaction.
   */
  context(workspace: Workspace, actor: AuditActor): Promise<AuditContext | null>;
  /** The same for a change no person makes, by the workspace's id alone. */
  system(workspaceId: string): Promise<AuditContext | null>;
}

interface Answer {
  until: number;
  answer: Promise<boolean>;
  /** The last thing the host itself said. */
  last: boolean | undefined;
}

/**
 * Asks at most once a minute per workspace; asks at once for one workspace share the answer. When
 * the host fails, the last answer it gave this process stands in, and with none, yes: a change is
 * never refused, and an event kept in error can be pruned where a lost one can't be got back.
 */
export function auditGate(deps: AuditGateDeps): AuditGate {
  const ask = deps.ask;
  const now = deps.now ?? Date.now;
  const answers = new Map<string, Answer>();

  async function asked(workspace: Workspace, entry: Answer): Promise<boolean> {
    if (!ask) return false;
    try {
      entry.last = await ask({ id: workspace.id, slug: workspace.slug });
      return entry.last;
    } catch (error) {
      deps.onError(error);
      return entry.last ?? true;
    }
  }

  async function on(workspace: Workspace): Promise<boolean> {
    if (!ask) return false;
    const kept = answers.get(workspace.id);
    if (kept && kept.until > now()) return kept.answer;
    const entry: Answer = {
      until: now() + AUDIT_ANSWER_MS,
      answer: Promise.resolve(true),
      last: kept?.last,
    };
    entry.answer = asked(workspace, entry);
    // Set again, so the map stays in the order workspaces were last asked about.
    answers.delete(workspace.id);
    answers.set(workspace.id, entry);
    if (answers.size > MAX_ANSWERS) {
      const oldest = answers.keys().next().value;
      if (oldest !== undefined) answers.delete(oldest);
    }
    return entry.answer;
  }

  async function context(workspace: Workspace, actor: AuditActor): Promise<AuditContext | null> {
    return (await on(workspace)) ? { workspaceId: workspace.id, actor } : null;
  }

  return {
    enabled: ask !== undefined,
    on,
    context,
    async system(workspaceId) {
      if (!ask) return null;
      const [workspace] = await deps
        .tenant()
        .withWorkspace(workspaceId, (tx) =>
          tx
            .select({ id: workspaces.id, slug: workspaces.slug })
            .from(workspaces)
            .where(eq(workspaces.id, workspaceId)),
        );
      return workspace ? context(workspace, { kind: "system" }) : null;
    },
  };
}
